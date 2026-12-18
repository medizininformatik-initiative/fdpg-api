import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { removeInPlaceAndReturnRemoved } from 'src/shared/utils/array.utils';
import { StorageService } from '../../storage/storage.service';
import { EventEngineService } from '../../event-engine/event-engine.service';
import { ReportCreateDto, ReportDto, ReportGetDto, ReportUpdateDto } from '../dto/proposal/report.dto';
import { UploadDto, UploadGetDto } from '../dto/upload.dto';
import { ModificationContext } from '../enums/modification-context.enum';
import { UseCaseUpload } from '../enums/upload-type.enum';
import { ProposalCrudService } from './proposal-crud.service';
import { ProposalDocument } from '../schema/proposal.schema';
import { ReportDocument } from '../schema/sub-schema/report.schema';
import { Upload } from '../schema/sub-schema/upload.schema';
import { addReport, addReportUpload, getBlobName } from '../utils/proposal.utils';
import { validateReportUploads } from '../utils/validate-report.util';
import { RegistrationFormReportService } from './registration-form-report.service';
import { ProposalType } from '../enums/proposal-type.enum';
import { PublicStorageService } from 'src/modules/storage';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { isUploadRefusal, rethrowUploadRejection } from 'src/shared/utils/rethrow-upload-rejection.util';

@Injectable()
export class ProposalReportService {
  private readonly logger = new Logger(ProposalReportService.name);

  constructor(
    private proposalCrudService: ProposalCrudService,
    private eventEngineService: EventEngineService,
    private storageService: StorageService,
    private publicStorageService: PublicStorageService,
    private registrationFormReportService: RegistrationFormReportService,
    private antivirusService: AntivirusService,
  ) {}

  /**
   * The earliest gate on the report paths. It runs before any write, any notification and any blob
   * deletion, so one infected file in a multi-file request leaves nothing persisted and nothing
   * destroyed. The storage services scan again at their own write boundary.
   */
  private async scanReportFiles(files: Express.Multer.File[], context: string): Promise<void> {
    await this.antivirusService.assertFilesAreAcceptable(files, {
      context,
      purpose: UseCaseUpload.ReportUpload,
    });
  }

  /**
   * Stores the files of one report. On a refusal the files this request already stored are deleted again before the
   * refusal is passed on, so a refused request leaves no blob behind (S11). Other failures keep today's tolerance.
   */
  private async storeReportFiles(
    proposalId: string,
    reportId: string,
    files: Express.Multer.File[],
    user: IRequestUser,
  ): Promise<UploadDto[]> {
    const uploadType = UseCaseUpload.ReportUpload;
    const results = await Promise.allSettled(
      files.map(async (file) => {
        const blobName = getBlobName(proposalId, uploadType, reportId);
        const scan = await this.storageService.uploadFile(blobName, file, user, uploadType);
        return new UploadDto(blobName, file, uploadType, user, scan);
      }),
    );
    const stored = results
      .filter((result): result is PromiseFulfilledResult<UploadDto> => result.status === 'fulfilled')
      .map((result) => result.value);
    try {
      rethrowUploadRejection(results);
    } catch (refusal) {
      await this.deleteBlobsQuietly(stored.map((upload) => upload.blobName));
      throw refusal;
    }
    return stored;
  }

  private async deleteBlobsQuietly(blobNames: string[]): Promise<void> {
    if (!blobNames.length) {
      return;
    }
    try {
      await this.storageService.deleteManyBlobs(blobNames);
    } catch (error) {
      this.logger.error(`Could not delete ${blobNames.length} report file(s) after a refused request`, error);
    }
  }

  private readonly projection = {
    projectAbbreviation: 1,
    reports: 1,
    owner: 1,
    type: 1,
    registerFormId: 1,
    registerInfo: 1,
  };

  async createReport(
    proposalId: string,
    reportCreateDto: ReportCreateDto,
    files: Express.Multer.File[],
    user: IRequestUser,
  ): Promise<ReportGetDto> {
    const proposal = await this.proposalCrudService.findDocument(
      proposalId,
      user,
      this.projection,
      true,
      ModificationContext.Report,
    );

    const report = new ReportDto(reportCreateDto);

    await this.scanReportFiles(files, `report ${report._id}`);

    const uploads = await this.storeReportFiles(proposal._id, report._id, files, user);
    uploads.forEach((upload) => addReportUpload(report, upload));

    addReport(proposal, report);
    this.registrationFormReportService.setRegistrationOutOfSync(proposal);
    await proposal.save();

    // The registration's copy is made before anyone is told. A refusal there takes the report back out again, so the
    // refused request leaves nothing behind and a retry does not create a second report (S11).
    const [registrationResult] = await Promise.allSettled([
      this.registrationFormReportService.handleReportCreate(proposal, report, files, user),
    ]);
    if (registrationResult.status === 'rejected' && isUploadRefusal(registrationResult.reason)) {
      await this.takeBackReport(proposal, report);
      throw registrationResult.reason;
    }

    const downloadTasks: Promise<void>[] = [];

    report.uploads.forEach((upload) => {
      const task = async () => {
        const downloadUrl = await this.storageService.getSasUrl(upload.blobName, true);
        (upload as UploadGetDto).downloadUrl = downloadUrl;
      };
      downloadTasks.push(task());
    });

    const sendNotifications = this.eventEngineService.handleProposalReportCreate(proposal, report);
    await Promise.allSettled([...downloadTasks, sendNotifications]);

    const plain = structuredClone(report);
    return plainToInstance(ReportGetDto, plain, { strategy: 'excludeAll' });
  }

  async getAllReports(proposalId: string, user: IRequestUser): Promise<ReportGetDto[]> {
    const projection = {
      type: 1,
      'reports._id': 1,
      'reports.uploads': 1,
      'reports.title': 1,
      'reports.createdAt': 1,
      'reports.updatedAt': 1,
      registerInfo: 1,
    };
    const proposal = await this.proposalCrudService.findDocument(proposalId, user, projection, false);

    const tasks: Promise<void>[] = [];
    proposal.reports.forEach((report) => {
      report.uploads.forEach((upload) => {
        const task = async () => {
          let downloadUrl: string;

          if (proposal.type === ProposalType.RegisteringForm) {
            downloadUrl = await this.publicStorageService.getPublicUrl(upload.blobName);
          } else {
            downloadUrl = await this.storageService.getSasUrl(upload.blobName, true);
          }

          (upload as UploadGetDto).downloadUrl = downloadUrl;
        };
        tasks.push(task());
      });
    });

    await Promise.allSettled(tasks);
    return plainToInstance(ReportGetDto, proposal.reports ?? [], { strategy: 'excludeAll' });
  }

  async getReportContent(proposalId: string, reportId: string, user: IRequestUser): Promise<string> {
    const projection = {
      'reports.content': 1,
      'reports._id': 1,
    };
    const proposal = await this.proposalCrudService.findDocument(proposalId, user, projection, false);

    const report = proposal.reports.find((report) => report._id.toString() === reportId);
    if (!report) {
      throw new NotFoundException('Report not found');
    }

    return report.content;
  }

  async updateReport(
    proposalId: string,
    reportId: string,
    reportUpdateDto: ReportUpdateDto,
    files: Express.Multer.File[],
    user: IRequestUser,
  ): Promise<ReportGetDto> {
    const { keepUploads, ...updateDto } = reportUpdateDto;
    validateReportUploads(keepUploads, files);

    const proposal = await this.proposalCrudService.findDocument(
      proposalId,
      user,
      this.projection,
      true,
      ModificationContext.Report,
    );

    const reportIdx = proposal.reports.findIndex((report: ReportDocument) => report._id.toString() === reportId);

    if (reportIdx === -1) {
      throw new NotFoundException('Report not found');
    }

    // Scanned before the removed attachments are dropped: a rejected update must not have already
    // deleted the blobs the caller is replacing.
    await this.scanReportFiles(files, `report ${reportId}`);

    // The new files are stored first, and the removed ones are deleted only once the save holds: a refused file then
    // leaves the stored report and its files as they were (S11).
    const uploads = await this.storeReportFiles(proposal._id, reportId, files, user);

    const conditionToRemove = (upload: Upload) => !keepUploads.includes(upload._id.toString());
    const removedUploads = removeInPlaceAndReturnRemoved(proposal.reports[reportIdx].uploads, conditionToRemove);
    uploads.forEach((upload) => addReportUpload(proposal.reports[reportIdx], upload));

    proposal.reports[reportIdx].title = updateDto.title;
    proposal.reports[reportIdx].content = updateDto.content;

    this.registrationFormReportService.setRegistrationOutOfSync(proposal);

    const saveResult = await proposal.save();

    if (removedUploads.length > 0) {
      if (proposal.type === ProposalType.RegisteringForm) {
        await this.publicStorageService.deleteManyBlobs(removedUploads.map((upload) => upload.blobName));
      } else {
        await this.storageService.deleteManyBlobs(removedUploads.map((upload) => upload.blobName));
      }
    }
    const report = saveResult.reports.find((report) => report._id.toString() === reportId) as ReportDocument;

    const downloadLinkTasks: Promise<void>[] = [];

    const plainReport = report.toObject();
    plainReport.uploads.forEach((upload) => {
      const task = async () => {
        let downloadUrl: string;

        if (proposal.type === ProposalType.RegisteringForm) {
          downloadUrl = await this.publicStorageService.getPublicUrl(upload.blobName);
        } else {
          downloadUrl = await this.storageService.getSasUrl(upload.blobName, true);
        }

        (upload as UploadGetDto).downloadUrl = downloadUrl;
      };
      downloadLinkTasks.push(task());
    });

    const syncRegistration = this.registrationFormReportService.handleReportUpdate(
      proposal,
      reportId,
      reportUpdateDto,
      files,
      user,
    );
    // A refusal here still reaches the caller. The update is saved by then, but a retry changes the same report again
    // and creates nothing new.
    const followUpResults = await Promise.allSettled([...downloadLinkTasks, syncRegistration]);
    rethrowUploadRejection(followUpResults);

    return plainToInstance(ReportGetDto, plainReport, { strategy: 'excludeAll' });
  }

  /** Removes a report this request just saved, with its files, after the registration refused its copy. */
  private async takeBackReport(proposal: ProposalDocument, report: ReportDto): Promise<void> {
    const index = proposal.reports.findIndex((stored) => stored._id.toString() === report._id.toString());
    if (index !== -1) {
      proposal.reports.splice(index, 1);
    }
    await proposal.save();
    await this.deleteBlobsQuietly(report.uploads.map((upload) => upload.blobName));
  }

  async deleteReport(proposalId: string, reportId: string, user: IRequestUser): Promise<void> {
    const proposal = await this.proposalCrudService.findDocument(
      proposalId,
      user,
      this.projection,
      true,
      ModificationContext.Report,
    );

    const reportIdx = proposal.reports.findIndex((report: ReportDocument) => report._id.toString() === reportId);

    if (reportIdx === -1) {
      return;
    }

    if (proposal.reports[reportIdx].uploads.length > 0) {
      if (proposal.type === ProposalType.RegisteringForm) {
        await this.publicStorageService.deleteManyBlobs(
          proposal.reports[reportIdx].uploads.map((upload) => upload.blobName),
        );
      } else {
        await this.storageService.deleteManyBlobs(proposal.reports[reportIdx].uploads.map((upload) => upload.blobName));
      }
    }

    proposal.reports.splice(reportIdx, 1);

    this.registrationFormReportService.setRegistrationOutOfSync(proposal);

    await proposal.save();
    await this.registrationFormReportService.handleReportDelete(proposal, reportId, user);
  }
}
