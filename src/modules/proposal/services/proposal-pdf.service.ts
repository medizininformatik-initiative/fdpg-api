import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AdminConfigService } from 'src/modules/admin/admin-config.service';
import { FeasibilityService } from 'src/modules/feasibility/feasibility.service';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { SupportedMimetype } from '../enums/supported-mime-type.enum';
import { addUpload, getBlobName } from '../utils/proposal.utils';
import { UseCaseUpload } from '../enums/upload-type.enum';
import { StorageService } from 'src/modules/storage/storage.service';
import { UploadDto } from '../dto/upload.dto';
import { Proposal, ProposalDocument } from '../schema/proposal.schema';
import { ClassTransformOptions, plainToClass } from 'class-transformer';
import { OutputGroup } from 'src/shared/enums/output-group.enum';
import { ProposalValidation } from '../enums/porposal-validation.enum';
import { isConfiguredApplication } from '../utils/legacy-dife.util';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { PdfEngineService } from 'src/modules/pdf-engine/pdf-engine.service';
import { ProposalGetDto } from '../dto/proposal/proposal.dto';
import { SchedulerRegistry } from '@nestjs/schedule';
import { SelectedCohort } from '../schema/sub-schema/user-project/selected-cohort.schema';

@Injectable()
export class ProposalPdfService {
  constructor(
    @InjectModel(Proposal.name)
    private proposalModel: Model<ProposalDocument>,
    private feasibilityService: FeasibilityService,
    private adminConfigService: AdminConfigService,
    private storageService: StorageService,
    private pdfEngineService: PdfEngineService,
    private schedulerRegistry: SchedulerRegistry,
  ) {}

  async fetchAndGenerateFeasibilityPdf(proposal: Proposal, user: IRequestUser) {
    const hasLegacyFeasibilityId = proposal.userProject.feasibility?.id !== undefined;
    const selectedCohorts = proposal.userProject.cohorts?.selectedCohorts || [];
    if (hasLegacyFeasibilityId || selectedCohorts.length > 0) {
      const cohorts: SelectedCohort[] = selectedCohorts.map((cohort: SelectedCohort) => ({
        feasibilityQueryId: cohort.feasibilityQueryId,
        label: cohort.label,
        comment: cohort.comment,
        uploadId: cohort.uploadId,
        isManualUpload: cohort.isManualUpload,
      }));

      if (
        hasLegacyFeasibilityId &&
        !cohorts.some((cohort) => cohort.feasibilityQueryId === proposal.userProject.feasibility.id)
      ) {
        const newCohort: SelectedCohort = {
          feasibilityQueryId: proposal.userProject.feasibility.id,
          label: 'Machbarkeits-Anfrage',
          isManualUpload: false,
          comment: undefined,
        };
        proposal.userProject.cohorts?.selectedCohorts?.push(newCohort);
      }

      const updatedStatus = await Promise.allSettled(
        proposal.userProject.cohorts?.selectedCohorts?.map(async (cohort) => {
          if (cohort.isManualUpload) {
            return cohort;
          }

          try {
            const queryContent = await this.feasibilityService.getQueryContentById(cohort.feasibilityQueryId, 'JSON');
            const feasibilityBuffer = Buffer.from(JSON.stringify(queryContent, null, 2));
            const feasibilityFile: Express.Multer.File = {
              buffer: feasibilityBuffer,
              originalname: `${cohort.label}.json`,
              mimetype: SupportedMimetype.Json,
              size: Buffer.byteLength(feasibilityBuffer),
            } as Express.Multer.File;

            const feasibilityBlobName = getBlobName(proposal._id, UseCaseUpload.FeasibilityQuery);
            await this.storageService.uploadFile(feasibilityBlobName, feasibilityFile, user);
            const feasibilityUpload = new UploadDto(
              feasibilityBlobName,
              feasibilityFile,
              UseCaseUpload.FeasibilityQuery,
              user,
            );

            addUpload(proposal, feasibilityUpload);
            cohort.uploadId = feasibilityUpload._id;
          } catch (e) {
            console.error("Couldn't fetch feasibility resources", e);
          }

          return cohort;
        }),
      );

      const failed = updatedStatus.filter((req) => req.status === 'rejected').map((req) => req.reason);

      if (failed.length > 0) {
        console.error(
          `Some cohorts could not be saved for proposalId '${proposal._id}': ${failed.reduce((prev, curr) => prev + '\n\n' + curr, '')}`,
        );
      }
    }
  }

  async createProposalPdf(proposal: ProposalDocument, user: IRequestUser) {
    await Promise.all(
      (proposal.selectedDataSources ?? [PlatformIdentifier.Mii]).map(async (dataSource) => {
        const task = async () => {
          const dataPrivacyTextForUsage = await this.createPrivacyTextForUsage(proposal);
          const pdfBuffer = await this.createPdfBuffer(proposal, dataPrivacyTextForUsage, [dataSource]);
          const pdfFile: Express.Multer.File = {
            buffer: pdfBuffer,
            originalname: `${proposal.projectAbbreviation}_proposal_${dataSource}.pdf`,
            mimetype: SupportedMimetype.Pdf,
            size: Buffer.byteLength(pdfBuffer),
          } as Express.Multer.File;
          const pdfBlobName = getBlobName(proposal._id, UseCaseUpload.ProposalPDF);
          await this.storageService.uploadFile(pdfBlobName, pdfFile, user);
          const pdfUpload = new UploadDto(pdfBlobName, pdfFile, UseCaseUpload.ProposalPDF, user);

          // One atomic push, never a save of `proposal`: by now that document is stale. Saving it raised the
          // version, so a vote or status change that had loaded the application in the meantime failed with a
          // VersionError (TC-32). The push leaves the version alone and also serves two timers of one application.
          // `updatedAt` moves as the save's hook moved it.
          await this.proposalModel.updateOne(
            { _id: proposal._id },
            { $push: { uploads: pdfUpload }, $set: { updatedAt: new Date() } },
          );
        };

        // We schedule the task to release the thread
        const milliseconds = 500;
        const name = `ContractTimeout-${proposal._id}_${dataSource}`;
        const timeout = setTimeout(async () => await task(), milliseconds);
        this.schedulerRegistry.addTimeout(name, timeout);
      }),
    );
  }

  async getPdfProposalFile(proposal: ProposalDocument, user: IRequestUser): Promise<Buffer> {
    const dataPrivacyTextForUsage = await this.createPrivacyTextForUsage(proposal);
    const pdfBuffer = await this.createPdfBuffer(proposal, dataPrivacyTextForUsage, user.assignedDataSources);
    return pdfBuffer;
  }

  async createPdfBuffer(
    proposal: ProposalDocument,
    dataPrivacyTextForUsage: Array<{ headline: string; text: string; usageType: string }>,
    dataSources: PlatformIdentifier[],
  ): Promise<Buffer> {
    const plain = proposal.toObject();
    const getDto = plainToClass(ProposalGetDto, plain, {
      strategy: 'excludeAll',
      groups: [ProposalValidation.IsOutput, OutputGroup.PdfOutput],
      selectedDataSources: [...(proposal.selectedDataSources ? proposal.selectedDataSources : [])],
    } as ClassTransformOptions);

    const pdfBuffer = await this.pdfEngineService.createProposalPdf(getDto, dataPrivacyTextForUsage, dataSources);
    return pdfBuffer;
  }

  async createPrivacyTextForUsage(proposal: Proposal): Promise<any[]> {
    let dataPrivacyTextForUsage = [];
    if (proposal.userProject.typeOfUse.usage.length !== 0) {
      const MiiDataPrivacyText = await this.adminConfigService.getDataPrivacyConfig(PlatformIdentifier.Mii);

      dataPrivacyTextForUsage = proposal.userProject.typeOfUse.usage.map((usage) => MiiDataPrivacyText.messages[usage]);
    }
    // Legacy DIfE display (PHASE1-RULES decision 2): the DIfE privacy text belongs to old applications only; an
    // application to a configured data source (the configured DIfE included) has its own texts in its form.
    if (!isConfiguredApplication(proposal) && proposal.userProject.typeOfUse.difeUsage?.length) {
      const DifeDataPrivacyText = await this.adminConfigService.getDataPrivacyConfig(PlatformIdentifier.LegacyDife);
      dataPrivacyTextForUsage.push(DifeDataPrivacyText.messages.all);
    }
    return dataPrivacyTextForUsage.filter(Boolean);
  }
}
