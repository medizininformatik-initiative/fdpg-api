import { Injectable, Logger } from '@nestjs/common';
import { Proposal } from '../schema/proposal.schema';
import { ReportCreateDto, ReportDto, ReportGetDto, ReportUpdateDto } from '../dto/proposal/report.dto';
import { PublicStorageService } from 'src/modules/storage';
import { addReport, addReportUpload, getBlobName } from '../utils/proposal.utils';
import { UseCaseUpload } from '../enums/upload-type.enum';
import { UploadDto, UploadGetDto } from '../dto/upload.dto';
import { ModificationContext } from '../enums/modification-context.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { RegistrationFormCrudService } from './registration-form-crud.service';
import { ReportDocument } from '../schema/sub-schema/report.schema';
import { Upload } from '../schema/sub-schema/upload.schema';
import { removeInPlaceAndReturnRemoved } from 'src/shared/utils/array.utils';
import { plainToInstance } from 'class-transformer';
import { ProposalType } from '../enums/proposal-type.enum';
import { SyncStatus } from '../enums/sync-status.enum';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { rethrowUploadRejection } from 'src/shared/utils/rethrow-upload-rejection.util';
import { sanitizeForLog } from 'src/shared/utils/sanitize-for-log.util';

@Injectable()
export class RegistrationFormReportService {
  private readonly logger = new Logger(RegistrationFormReportService.name);

  constructor(
    private readonly publicStorageService: PublicStorageService,
    private readonly registrationFormCrudService: RegistrationFormCrudService,
    private readonly antivirusService: AntivirusService,
  ) {}

  async handleReportCreate(
    proposal: Proposal,
    reportCreateDto: ReportCreateDto,
    files: Express.Multer.File[],
    user: IRequestUser,
  ): Promise<ReportGetDto> {
    if (!this.registrationFormCrudService.checkProposalType(proposal)) {
      return;
    }

    const registration = await this.registrationFormCrudService.getRegistration(
      proposal,
      user,
      ModificationContext.Report,
    );

    const report = new ReportDto(reportCreateDto);

    // Nothing is written until every file in the request has been through the gate, so one
    // refusal leaves no attachment behind in the anonymously readable bucket.
    await this.antivirusService.assertFilesAreAcceptable(files, {
      context: `registration report ${report._id}`,
      purpose: UseCaseUpload.ReportUpload,
    });

    const uploadTasks = files.map(async (file) => {
      const uploadType = UseCaseUpload.ReportUpload;
      const blobName = getBlobName(proposal._id, uploadType, report._id);

      this.logger.debug(`Uploading report file - blobName: ${sanitizeForLog(blobName)}, files count: ${files.length}`);
      const scan = await this.publicStorageService.uploadFile(blobName, file, uploadType);
      const upload = new UploadDto(blobName, file, uploadType, user, scan);
      return upload;
    });

    const taskResults = await Promise.allSettled(uploadTasks);
    rethrowUploadRejection(taskResults);
    taskResults.forEach((result) => {
      if (result.status === 'fulfilled') {
        addReportUpload(report, result.value);
      }
    });

    addReport(registration, report);

    await registration.save();

    const downloadTasks: Promise<void>[] = [];

    report.uploads.forEach((upload) => {
      const task = async () => {
        const downloadUrl = await this.publicStorageService.getPublicUrl(upload.blobName);
        (upload as UploadGetDto).downloadUrl = downloadUrl;
      };
      downloadTasks.push(task());
    });

    await Promise.allSettled([...downloadTasks]);
    await this.registrationFormCrudService.setRegistrationOutOfSync(registration._id);

    const plain = structuredClone(report);
    return plainToInstance(ReportGetDto, plain, { strategy: 'excludeAll' });
  }

  async handleReportUpdate(
    proposal: Proposal,
    reportId: string,
    reportUpdateDto: ReportUpdateDto,
    files: Express.Multer.File[],
    user: IRequestUser,
  ): Promise<ReportGetDto> {
    if (!this.registrationFormCrudService.checkProposalType(proposal)) {
      return;
    }

    this.logger.log(
      `Syncing report update (${reportId}) from proposal ${proposal.projectAbbreviation} to registration`,
    );

    const registration = await this.registrationFormCrudService.getRegistration(
      proposal,
      user,
      ModificationContext.Report,
    );

    const reportIdx = registration.reports.findIndex((report: ReportDocument) => report._id.toString() === reportId);

    if (reportIdx === -1) {
      this.logger.warn(
        `Report ${reportId} not found in registration ${registration.projectAbbreviation} for update sync`,
      );
      return;
    }

    const { keepUploads, ...updateDto } = reportUpdateDto;

    // Scanned before the removed attachments are dropped: a rejected update must not have already
    // deleted the blobs the caller is replacing.
    await this.antivirusService.assertFilesAreAcceptable(files, {
      context: `registration report ${reportId}`,
      purpose: UseCaseUpload.ReportUpload,
    });

    // Remove uploads that are not in keepUploads
    const conditionToRemove = (upload: Upload) => !keepUploads.includes(upload._id.toString());
    const removedUploads = removeInPlaceAndReturnRemoved(registration.reports[reportIdx].uploads, conditionToRemove);

    if (removedUploads.length > 0) {
      await this.publicStorageService.deleteManyBlobs(removedUploads.map((upload) => upload.blobName));
    }

    // Add new uploads
    const uploadTasks = files.map(async (file) => {
      const uploadType = UseCaseUpload.ReportUpload;
      const blobName = getBlobName(proposal._id, uploadType, reportId);
      const scan = await this.publicStorageService.uploadFile(blobName, file, uploadType);
      const upload = new UploadDto(blobName, file, uploadType, user, scan);
      return upload;
    });

    const taskResults = await Promise.allSettled(uploadTasks);
    rethrowUploadRejection(taskResults);
    taskResults.forEach((result) => {
      if (result.status === 'fulfilled') {
        registration.reports[reportIdx].uploads.push(result.value);
      }
    });

    // Updated in place. A Mongoose subdocument carries its data in an internal cache rather than
    // in own properties, so replacing the array entry with a spread of it stores an entry without
    // uploads: both the kept attachments and the ones just uploaded would be dropped on save.
    const report = registration.reports[reportIdx] as ReportDocument;
    report.title = updateDto.title;
    report.content = updateDto.content;

    await registration.save();

    // Detached from the stored document before the download URLs are attached, so a transient
    // field is never written back by a later save of the same document.
    const plainReport = report.toObject();

    const downloadTasks: Promise<void>[] = [];
    plainReport.uploads.forEach((upload) => {
      const task = async () => {
        const downloadUrl = await this.publicStorageService.getPublicUrl(upload.blobName);
        (upload as UploadGetDto).downloadUrl = downloadUrl;
      };
      downloadTasks.push(task());
    });

    await Promise.allSettled(downloadTasks);

    this.logger.log(
      `Successfully synced report update '${updateDto.title}' (${reportId}) to registration ${registration.projectAbbreviation}`,
    );
    await this.registrationFormCrudService.setRegistrationOutOfSync(registration._id);

    return plainToInstance(ReportGetDto, plainReport, { strategy: 'excludeAll' });
  }

  async handleReportDelete(proposal: Proposal, reportId: string, user: IRequestUser): Promise<void> {
    if (!this.registrationFormCrudService.checkProposalType(proposal)) {
      return;
    }

    this.logger.log(
      `Syncing report deletion (${reportId}) from proposal ${proposal.projectAbbreviation} to registration`,
    );

    const registration = await this.registrationFormCrudService.getRegistration(
      proposal,
      user,
      ModificationContext.Report,
    );

    const reportIdx = registration.reports.findIndex((report: ReportDocument) => report._id.toString() === reportId);

    if (reportIdx === -1) {
      this.logger.warn(
        `Report ${reportId} not found in registration ${registration.projectAbbreviation} for delete sync`,
      );
      return;
    }

    // Delete uploads from storage
    if (registration.reports[reportIdx].uploads.length > 0) {
      await this.publicStorageService.deleteManyBlobs(
        registration.reports[reportIdx].uploads.map((upload) => upload.blobName),
      );
    }

    // Remove report from registration
    registration.reports.splice(reportIdx, 1);

    await registration.save();

    this.logger.log(
      `Successfully synced report deletion (${reportId}) to registration ${registration.projectAbbreviation}`,
    );
    await this.registrationFormCrudService.setRegistrationOutOfSync(registration._id);
  }

  async setRegistrationOutOfSync(proposal: Proposal): Promise<void> {
    if (proposal.type === ProposalType.RegisteringForm) {
      proposal.registerInfo.syncStatus = SyncStatus.OutOfSync;
    }
    return;
  }
}
