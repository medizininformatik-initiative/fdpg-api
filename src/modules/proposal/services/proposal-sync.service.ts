import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { plainToClass } from 'class-transformer';
import { Proposal, ProposalDocument } from '../schema/proposal.schema';
import { AcptPluginClient } from '../../app/acpt-plugin/acpt-plugin.client';
import { LocationService } from '../../location/service/location.service';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { Role } from 'src/shared/enums/role.enum';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { ProposalType } from '../enums/proposal-type.enum';
import { SyncStatus } from '../enums/sync-status.enum';
import { ProposalStatus } from '../enums/proposal-status.enum';
import { AcptMetaField, AcptProjectDto, AcptResearcherDto, AcptLocationDto } from '../dto/acpt-plugin/acpt-project.dto';
import { getPublishedProposalStatus } from '../utils/published-proposal-status.util';
import { SyncResultDto, BulkSyncResultsDto, SyncErrorDto } from '../dto/sync-result.dto';
import { StorageService } from '../../storage/storage.service';
import { sanitizeForLog } from 'src/shared/utils/sanitize-for-log.util';
import { DirectUpload } from '../enums/upload-type.enum';
import { LocationDto } from 'src/modules/location/dto/location.dto';
import { BiosampleCode } from '../enums/biosample-code.enum';
import { Department } from '../enums/department.enum';
import { getProjectCategoryMediaId } from '../utils/project-category-media.util';

@Injectable()
export class ProposalSyncService {
  private readonly logger = new Logger(ProposalSyncService.name);

  constructor(
    @InjectModel(Proposal.name)
    private proposalModel: Model<ProposalDocument>,
    private acptPluginClient: AcptPluginClient,
    private storageService: StorageService,
    private locationService: LocationService,
  ) {}

  async syncProposal(proposalId: string, user: IRequestUser, skipCacheClear: boolean = false): Promise<SyncResultDto> {
    this.logger.log(`Starting sync for proposal ${proposalId}`);
    const proposal = await this.findAndValidate(proposalId, user);

    if (!skipCacheClear) {
      await this.acptPluginClient.clearCache();
    }

    try {
      await this.updateSyncStatus(proposal._id.toString(), SyncStatus.Syncing);

      const hasRealId = proposal.registerInfo?.acptPluginId;
      const isUpdate = !!hasRealId;

      this.logger.log(
        `Sync mode: ${isUpdate ? 'UPDATE' : 'CREATE'} (acptPluginId: ${proposal.registerInfo?.acptPluginId || 'none'})`,
      );

      const acptPluginId = await this.callAcptPlugin(proposal, isUpdate);

      const currentProposal = await this.proposalModel.findById(proposal._id);
      if (!currentProposal) {
        throw new NotFoundException('Proposal not found after sync');
      }

      if (currentProposal.registerInfo?.syncStatus === SyncStatus.SyncFailed) {
        this.logger.warn(`Proposal ${proposalId} was marked as failed by another process. Aborting success update.`);
        return plainToClass(
          SyncResultDto,
          {
            success: false,
            proposalId: proposal._id.toString(),
            projectAbbreviation: proposal.projectAbbreviation,
            error: 'Sync was cancelled or failed',
          },
          { excludeExtraneousValues: true },
        );
      }

      if (!currentProposal.registerInfo) {
        currentProposal.registerInfo = {} as any;
      }
      currentProposal.registerInfo.syncStatus = SyncStatus.Synced;
      currentProposal.registerInfo.lastSyncedAt = new Date();
      currentProposal.registerInfo.lastSyncError = null;
      currentProposal.registerInfo.syncRetryCount = 0;
      currentProposal.registerInfo.acptPluginId = acptPluginId;

      if (currentProposal.status !== ProposalStatus.Published) {
        currentProposal.status = ProposalStatus.Published;
      }

      await currentProposal.save();

      this.logger.log(
        `Successfully synced proposal ${proposal.projectAbbreviation} with ACPT Plugin ID: ${acptPluginId}`,
      );

      return plainToClass(
        SyncResultDto,
        {
          success: true,
          proposalId: proposal._id.toString(),
          projectAbbreviation: proposal.projectAbbreviation,
        },
        { excludeExtraneousValues: true },
      );
    } catch (error) {
      // Handle timeout specifically
      const errorMessage = error.message || 'Unknown error';
      const isTimeout =
        errorMessage.includes('timeout') || errorMessage.includes('ETIMEDOUT') || errorMessage.includes('ECONNABORTED');

      if (isTimeout) {
        this.logger.error(`TIMEOUT ERROR during sync for proposal ${proposalId}: ${errorMessage}`);
      } else {
        this.logger.error(`Sync failed for proposal ${proposalId}: ${errorMessage}`);
      }

      await this.handleSyncFailure(proposal._id.toString(), error);

      return plainToClass(
        SyncResultDto,
        {
          success: false,
          proposalId: proposal._id.toString(),
          projectAbbreviation: proposal.projectAbbreviation,
          error: errorMessage,
        },
        { excludeExtraneousValues: true },
      );
    }
  }

  async retrySync(proposalId: string, user: IRequestUser): Promise<SyncResultDto> {
    const proposal = await this.findAndValidate(proposalId, user);

    const retryCount = proposal.registerInfo?.syncRetryCount || 0;

    if (!proposal.registerInfo) {
      proposal.registerInfo = {} as any;
    }
    proposal.registerInfo.syncRetryCount = retryCount + 1;
    await proposal.save();

    this.logger.log(`Retrying sync for proposal ${proposalId} (attempt ${retryCount + 1})`);

    return this.syncProposal(proposalId, user);
  }

  async syncAllProposals(user: IRequestUser): Promise<BulkSyncResultsDto> {
    this.validateFdpgPermissions(user);

    this.logger.log('Clearing cache before bulk sync to fetch fresh data from WordPress');
    await this.acptPluginClient.clearCache();

    const proposals = await this.proposalModel.find({
      type: ProposalType.RegisteringForm,
      status: ProposalStatus.Published,
      'registerInfo.syncStatus': { $in: [SyncStatus.OutOfSync, SyncStatus.SyncFailed, SyncStatus.NotSynced] },
    });

    if (proposals.length === 0) {
      throw new BadRequestException('No proposals to sync');
    }

    this.logger.log(`Starting bulk sync for ${proposals.length} proposals with concurrency limit of 3`);
    this.logger.log('Cache will be reused across all proposals for optimal performance');

    const results = {
      total: proposals.length,
      synced: 0,
      failed: 0,
      errors: [] as Array<SyncErrorDto>,
    };

    const syncResults = await this.syncWithConcurrency(
      proposals.map((p) => () => this.syncProposal(p._id.toString(), user, true)),
      3,
    );

    syncResults.forEach((result) => {
      if (result.success) {
        results.synced++;
      } else {
        results.failed++;
        results.errors.push({
          projectAbbreviation: result.projectAbbreviation,
          error: result.error || 'Unknown error',
        });
      }
    });

    this.logger.log('Clearing cache after bulk sync completion');
    await this.acptPluginClient.clearCache();

    this.logger.log(`Bulk sync completed: ${results.synced}/${results.total} synced, ${results.failed} failed`);

    return plainToClass(BulkSyncResultsDto, results, { excludeExtraneousValues: true });
  }

  private async logStep<T>(
    stepNumber: string,
    stepName: string,
    operation: () => Promise<T>,
    onSuccess?: (result: T) => string,
  ): Promise<T> {
    this.logger.log(`${stepNumber} ${stepName} - STARTING`);
    const startTime = Date.now();

    try {
      const result = await operation();
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);

      const successMsg = onSuccess ? onSuccess(result) : `${stepNumber} ${stepName} - COMPLETED in ${duration}s`;

      this.logger.log(successMsg);
      return result;
    } catch (error) {
      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      this.logger.error(`${stepNumber} ${stepName} - FAILED after ${duration}s: ${error.message}`, error.stack);
      throw error;
    }
  }

  private async callAcptPlugin(proposal: ProposalDocument, isUpdate: boolean): Promise<string> {
    try {
      // Step 1: Sync researchers first (they need to exist before project)
      const researcherIds = await this.logStep(
        '[1/5]',
        `Syncing researchers for project ${proposal.projectAbbreviation}`,
        () => this.syncResearchers(proposal),
        (ids) => `[1/5] ✓ Synced ${ids.length} researcher(s) for project ${proposal.projectAbbreviation}`,
      );

      // Step 2: Sync locations (they need to exist before project)
      const { locationIds, participantInstituteIds } = await this.logStep(
        '[2/5]',
        `Syncing locations for project ${proposal.projectAbbreviation}`,
        () => this.syncLocations(proposal),
        (result) =>
          `[2/5] ✓ Synced ${result.locationIds.length} desired location(s) and ${result.participantInstituteIds.length} participant institute(s) for project ${proposal.projectAbbreviation}`,
      );

      // Step 3: Upload project logo if available
      const projectLogoWPId = await this.logStep(
        '[3/5]',
        `Processing project logo for project ${proposal.projectAbbreviation}`,
        async () => {
          const projectLogo = proposal.uploads?.find((upload) => upload.type === DirectUpload.ProjectLogo);

          if (!projectLogo?.blobName) {
            this.logger.log('No project logo to process');
            return undefined;
          }

          try {
            this.logger.log(`Copying project logo to public bucket: ${sanitizeForLog(projectLogo.fileName)}`);
            const targetBlobName = `${projectLogo.blobName}-${projectLogo.fileName}`;
            const publicLogoUrl = await this.storageService.copyToPublicBucketWithName(
              projectLogo.blobName,
              targetBlobName,
            );
            const result = await this.acptPluginClient.importFile({
              fileUrl: publicLogoUrl,
              title: projectLogo.fileName,
              altText: proposal.projectAbbreviation + ' Logo',
            });
            return result.id;
          } catch (error) {
            this.logger.error(`Failed to upload project logo: ${error.message}`, error.stack);
            return undefined;
          }
        },
        (wpId) =>
          wpId ? `[3/5] ✓ Project logo uploaded (WordPress ID: ${wpId})` : `[3/5] ✓ No project logo processed`,
      );

      // Step 4: Upload attachments if available (organized by report)
      const reportAttachmentsPerReport = await this.logStep(
        '[4/5]',
        `Processing report attachments for project ${proposal.projectAbbreviation}`,
        async () => {
          const attachmentsByReport: number[][] = [];
          const reports = proposal.reports || [];

          if (reports.length === 0) {
            this.logger.log('No reports to process attachments for');
            return attachmentsByReport;
          }

          // Limit to maximum 3 reports for ACPT registration
          const reportsToProcess = reports.slice(0, 3);
          let totalUploaded = 0;

          for (let reportIndex = 0; reportIndex < reportsToProcess.length; reportIndex++) {
            const report = reportsToProcess[reportIndex];
            const reportAttachments = report.uploads || [];
            const uploadedIds: number[] = [];

            if (reportAttachments.length === 0) {
              this.logger.log(`Report ${reportIndex + 1} has no attachments`);
              attachmentsByReport.push(uploadedIds);
              continue;
            }

            this.logger.log(`Report ${reportIndex + 1} has ${reportAttachments.length} attachment(s) to process`);

            for (const attachment of reportAttachments) {
              if (attachment?.blobName) {
                try {
                  this.logger.log(
                    `Copying report ${reportIndex + 1} attachment to public bucket: ${sanitizeForLog(attachment.fileName)}`,
                  );
                  const targetBlobName = `${attachment.blobName}-${attachment.fileName}`;
                  const publicAttachmentUrl = await this.storageService.copyToPublicBucketWithName(
                    attachment.blobName,
                    targetBlobName,
                  );
                  const result = await this.acptPluginClient.importFile({
                    fileUrl: publicAttachmentUrl,
                    title: attachment.fileName,
                    altText: `${proposal.projectAbbreviation} Report ${reportIndex + 1} Attachment`,
                  });
                  uploadedIds.push(result.id);

                  this.logger.log(
                    `✓ Uploaded report ${reportIndex + 1} attachment: ${sanitizeForLog(attachment.fileName)} (WordPress ID: ${result.id})`,
                  );
                } catch (error) {
                  this.logger.error(
                    `Failed to upload report ${reportIndex + 1} attachment ${sanitizeForLog(attachment.fileName)}: ${sanitizeForLog(error.message)}`,
                    error.stack,
                  );
                }
              }
            }

            attachmentsByReport.push(uploadedIds);
          }

          return attachmentsByReport;
        },
        (attachmentsByReport) => {
          const totalAttachments = attachmentsByReport.reduce((sum, arr) => sum + arr.length, 0);
          return `[4/5] ✓ Uploaded ${totalAttachments} report attachment(s) across ${attachmentsByReport.length} report(s)`;
        },
      );

      // Step 5: Build project payload and create/update in WordPress
      return await this.logStep(
        '[5/5]',
        `${isUpdate ? 'Updating' : 'Creating'} project in ACPT Plugin for ${proposal.projectAbbreviation}`,
        async () => {
          const projectData: AcptProjectDto = await this.buildAcptPayload(
            proposal,
            researcherIds,
            locationIds,
            participantInstituteIds,
            projectLogoWPId,
            reportAttachmentsPerReport,
          );

          try {
            const projectResponse = isUpdate
              ? await this.acptPluginClient.updateProject(proposal.registerInfo?.acptPluginId, projectData)
              : await this.acptPluginClient.createProject(projectData);

            return projectResponse.id;
          } catch (error) {
            if (isUpdate && error.message?.includes('404')) {
              this.logger.warn(
                `Update failed with 404 for ID ${proposal.registerInfo?.acptPluginId}. Falling back to CREATE.`,
              );
              const projectResponse = await this.acptPluginClient.createProject(projectData);
              return projectResponse.id;
            }

            throw error;
          }
        },
        (wpId) =>
          `[5/5] ✓ Project ${isUpdate ? 'updated' : 'created'} successfully for ${proposal.projectAbbreviation} (WordPress ID: ${wpId})`,
      );
    } catch (error) {
      const errorMessage = error.message || 'Unknown error';
      const isTimeout =
        errorMessage.includes('timeout') || errorMessage.includes('ETIMEDOUT') || errorMessage.includes('ECONNABORTED');

      if (isTimeout) {
        throw new Error(
          `ACPT Plugin sync timed out: ${errorMessage}. This usually means the WordPress server is slow or unreachable. Try again later.`,
        );
      }

      throw new Error(`ACPT Plugin sync failed: ${errorMessage}`);
    }
  }

  private async syncResearchers(proposal: ProposalDocument): Promise<string[]> {
    const researcherIds: string[] = [];

    const researcher = proposal.projectResponsible?.researcher;

    if (!researcher?.firstName || !researcher?.lastName) {
      this.logger.warn(`No valid responsible scientist found for project ${proposal.projectAbbreviation}`);
      return researcherIds;
    }

    this.logger.log(
      `Syncing responsible scientist ${researcher.firstName} ${researcher.lastName} for project ${proposal.projectAbbreviation}`,
    );

    try {
      const researcherId = await this.ensureResearcherExists(
        researcher.firstName,
        researcher.lastName,
        researcher.title,
        researcher.affiliation,
      );

      if (researcherId) {
        researcherIds.push(researcherId);
      }
    } catch (error) {
      this.logger.error(`Failed to sync researcher ${researcher.firstName} ${researcher.lastName}: ${error.message}`);
      throw error;
    }

    return researcherIds;
  }

  private async ensureResearcherExists(
    firstName: string,
    lastName: string,
    title?: string,
    affiliation?: string,
  ): Promise<string | null> {
    const existingId = await this.acptPluginClient.findResearcherByName(firstName, lastName);

    if (existingId) {
      this.logger.log(`Researcher ${firstName} ${lastName} already exists with ID ${existingId}`);
      return existingId;
    }

    this.logger.log(`Creating new researcher: ${firstName} ${lastName}`);

    const researcherData: AcptResearcherDto = this.buildResearcherPayload(firstName, lastName, title, affiliation);

    const response = await this.acptPluginClient.createResearcher(researcherData);
    this.logger.log(`Created researcher ${firstName} ${lastName} with ID ${response.id}`);

    return response.id;
  }

  private buildResearcherPayload(
    firstName: string,
    lastName: string,
    title?: string,
    affiliation?: string,
  ): AcptResearcherDto {
    const meta: AcptMetaField[] = [
      { box: 'fdpgx-researcher-fields', field: 'fdpgx-firstname', value: firstName },
      { box: 'fdpgx-researcher-fields', field: 'fdpgx-lastname', value: lastName },
    ];

    if (title) {
      meta.push({ box: 'fdpgx-researcher-fields', field: 'fdpgx-scientifictitle', value: title });
    }

    if (affiliation) {
      meta.push({ box: 'fdpgx-researcher-fields', field: 'fdpgx-affiliation', value: affiliation });
    }

    return {
      title: `${title || ''} ${firstName} ${lastName}`.trim(),
      status: 'publish',
      content: '',
      acpt: { meta },
    };
  }

  private async syncLocations(
    proposal: ProposalDocument,
  ): Promise<{ locationIds: string[]; participantInstituteIds: string[] }> {
    const locationIds: string[] = [];
    const participantInstituteIds: string[] = [];

    const desiredLocationCodes = new Set<string>();

    const locationSource = proposal.registerInfo?.locations;
    locationSource?.forEach((loc) => {
      if (loc && loc !== 'VIRTUAL_ALL') {
        desiredLocationCodes.add(loc);
      }
    });

    this.logger.log(
      `Found ${desiredLocationCodes.size} desired locations to sync for project ${proposal.projectAbbreviation}`,
    );

    for (const locationCode of Array.from(desiredLocationCodes)) {
      try {
        const locationId = await this.ensureLocationExists(locationCode, 'miiLocation');
        if (locationId) {
          locationIds.push(locationId);
        }
      } catch (error) {
        this.logger.error(`Failed to sync desired location ${locationCode}: ${error.message}`);
      }
    }

    const participantInstituteIdentifiers = new Map<string, 'miiLocation' | 'instituteName'>();
    proposal.participants?.forEach((p) => {
      if (p.institute?.miiLocation) {
        participantInstituteIdentifiers.set(p.institute.miiLocation, 'miiLocation');
      } else if (p.institute?.name) {
        participantInstituteIdentifiers.set(p.institute.name, 'instituteName');
      }
    });

    this.logger.log(
      `Found ${participantInstituteIdentifiers.size} participant institutes to sync for project ${proposal.projectAbbreviation}`,
    );

    for (const [identifier, type] of participantInstituteIdentifiers.entries()) {
      try {
        const locationId = await this.ensureLocationExists(identifier, type);
        if (locationId) {
          participantInstituteIds.push(locationId);
        }
      } catch (error) {
        this.logger.error(`Failed to sync participant institute ${identifier}: ${error.message}`);
      }
    }

    return { locationIds, participantInstituteIds };
  }

  private async ensureLocationExists(
    locationIdentifier: string,
    type: 'miiLocation' | 'instituteName' = 'miiLocation',
  ): Promise<string | null> {
    // Legacy DIfE display (PHASE1-RULES decision 2): an old DIfE registration lists `DIFE` among its locations.
    // DIFE is not in the locations API, so it is used as-is; re-syncing the registration keeps it on the website.
    if (locationIdentifier === PlatformIdentifier.LegacyDife) {
      const existingId = await this.acptPluginClient.findLocationByName('DIFE');

      if (existingId) {
        this.logger.log(`Location DIFE already exists in WordPress with ID ${existingId}`);
        return existingId;
      }

      this.logger.log(`Creating new location in WordPress: DIFE`);
      const locationData: AcptLocationDto = this.buildLocationPayload('DIFE');
      const response = await this.acptPluginClient.createLocation(locationData);
      this.logger.log(`Created location DIFE with WordPress ID ${response.id}`);
      return response.id;
    }

    if (type === 'miiLocation') {
      const locations = await this.locationService.findAll();
      const location = locations.find((loc) => loc._id === locationIdentifier);

      if (location) {
        const displayName = location.display;
        if (!displayName) {
          this.logger.warn(`Location ${locationIdentifier} has no display name`);
          return null;
        }

        const existingId = await this.acptPluginClient.findLocationByName(displayName);

        if (existingId) {
          this.logger.log(
            `Location ${displayName} (ID: ${locationIdentifier}) already exists in WordPress with ID ${existingId}`,
          );
          return existingId;
        }

        this.logger.log(`Creating new location in WordPress: ${displayName} (ID: ${locationIdentifier})`);
        const locationData: AcptLocationDto = this.buildLocationPayload(location);
        const response = await this.acptPluginClient.createLocation(locationData);
        this.logger.log(`Created location ${displayName} with WordPress ID ${response.id}`);
        return response.id;
      } else {
        this.logger.warn(`MII Location ID ${locationIdentifier} not found in locations API`);
        return null;
      }
    } else {
      this.logger.log(`Processing institute name: ${locationIdentifier}`);

      const existingId = await this.acptPluginClient.findLocationByName(locationIdentifier);

      if (existingId) {
        this.logger.log(`Institute ${locationIdentifier} already exists in WordPress with ID ${existingId}`);
        return existingId;
      }

      this.logger.log(`Creating new institute in WordPress: ${locationIdentifier}`);
      const locationData: AcptLocationDto = this.buildLocationPayload(locationIdentifier);
      const response = await this.acptPluginClient.createLocation(locationData);
      this.logger.log(`Created institute ${locationIdentifier} with WordPress ID ${response.id}`);
      return response.id;
    }
  }

  private buildLocationPayload(locationNameOrDto: string | LocationDto): AcptLocationDto {
    if (typeof locationNameOrDto === 'string') {
      const meta: AcptMetaField[] = [{ box: 'location-fields', field: 'fdpgx-name', value: locationNameOrDto }];

      return {
        title: locationNameOrDto,
        status: 'publish',
        content: '',
        acpt: { meta },
      };
    }

    const location = locationNameOrDto;
    const meta: AcptMetaField[] = [{ box: 'location-fields', field: 'fdpgx-name', value: location.display }];

    if (location.definition) {
      meta.push({
        box: 'location-fields',
        field: 'fdpgx-city',
        value: location.definition,
      });
    }

    return {
      title: location.display,
      status: 'publish',
      content: '',
      acpt: { meta },
    };
  }

  private async buildAcptPayload(
    proposal: ProposalDocument,
    researcherIds: string[],
    locationIds: string[],
    participantInstituteIds: string[],
    projectLogoWPId: number | undefined = undefined,
    reportAttachmentsPerReport: number[][] = [],
  ): Promise<AcptProjectDto> {
    const meta: AcptMetaField[] = [];

    if (researcherIds.length > 0) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-researcher',
        value: researcherIds,
      });
    }

    if (locationIds.length > 0) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-location',
        value: locationIds,
      });
    }

    if (participantInstituteIds.length > 0) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-participantsinstitute',
        value: participantInstituteIds,
      });
    }

    if (projectLogoWPId !== undefined) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-projectlogo',
        value: [projectLogoWPId.toString()],
      });
    }

    if (proposal.userProject?.generalProjectInformation?.projectTitle) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-projecttitle',
        value: proposal.userProject.generalProjectInformation.projectTitle,
      });
    }

    if (proposal.projectAbbreviation) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-projectabbreviation',
        value: proposal.projectAbbreviation,
      });
    }

    const startTimeSource = proposal.registerInfo?.startTime;

    if (startTimeSource) {
      const startDate = new Date(startTimeSource);
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-projectstart',
        value: startDate.toISOString().split('T')[0],
      });
    }

    if (proposal.userProject?.generalProjectInformation?.projectDuration) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-projectduration',
        value: String(proposal.userProject.generalProjectInformation.projectDuration),
      });

      if (startTimeSource) {
        let endDate: Date;
        if (proposal.registerInfo?.isInternalRegistration && proposal.deadlines.DUE_DAYS_FINISHED_PROJECT) {
          // For internal registrations with a finished project deadline, set end date to that deadline
          endDate = new Date(proposal.deadlines.DUE_DAYS_FINISHED_PROJECT);
        } else {
          const startDate = new Date(startTimeSource);
          const duration = proposal.userProject.generalProjectInformation.projectDuration;
          endDate = new Date(startDate);
          endDate.setMonth(endDate.getMonth() + duration);
        }

        meta.push({
          box: 'project-fields',
          field: 'fdpgx-projectend',
          value: endDate.toISOString().split('T')[0],
        });
      }
    }

    const projectState = getPublishedProposalStatus(proposal.registerInfo?.originalProposalStatus);
    meta.push({
      box: 'project-fields',
      field: 'fdpgx-projectstate',
      value: projectState,
    });

    if (proposal.userProject?.projectDetails?.simpleProjectDescription) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-simpleprojectdescription',
        value: proposal.userProject.projectDetails.simpleProjectDescription,
      });
    }

    if (proposal.userProject?.projectDetails?.department) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-medicalfields',
        value: proposal.userProject?.projectDetails?.department.map((dep) =>
          Object.keys(Department).find((key) => Department[key] === dep),
        ),
      });
    }

    if (proposal.userProject?.projectDetails?.scientificBackground) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-scientificbackground',
        value: proposal.userProject.projectDetails.scientificBackground,
      });
    }

    if (proposal.userProject?.projectDetails?.hypothesisAndQuestionProjectGoals) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-hypothesisandquestionprojectgoals',
        value: proposal.userProject.projectDetails.hypothesisAndQuestionProjectGoals,
      });
    }

    if (proposal.userProject?.projectDetails?.materialAndMethods) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-materialandmethods',
        value: proposal.userProject.projectDetails.materialAndMethods,
      });
    }

    if (proposal.userProject?.generalProjectInformation?.projectFunding) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-fundingpartner',
        value: proposal.userProject.generalProjectInformation.projectFunding,
      });
    }

    if (proposal.userProject?.generalProjectInformation?.fundingReferenceNumber) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-projectfunding',
        value: proposal.userProject.generalProjectInformation.fundingReferenceNumber,
      });
    }

    if (proposal.userProject?.typeOfUse?.usage?.length > 0) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-usage',
        value: proposal.userProject.typeOfUse.usage.join(', '),
      });
    }

    if (proposal.userProject?.generalProjectInformation?.keywords?.length > 0) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-tags',
        value: proposal.userProject.generalProjectInformation.keywords,
      });
    }

    if (proposal.registerInfo?.diagnoses?.length > 0) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-diagnoses',
        value: proposal.registerInfo.diagnoses,
      });
    }

    if (proposal.registerInfo?.procedures?.length > 0) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-procedures',
        value: proposal.registerInfo.procedures,
      });
    }

    if (proposal.registerInfo?.projectUrl) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-url',
        value: proposal.registerInfo.projectUrl,
      });
    }

    if (proposal.registerInfo?.legalBasis) {
      meta.push({
        box: 'project-fields',
        field: 'fdpgx-legalbasis',
        value: ['1'], // "1" represents "has legal basis"
      });
    }

    // Local Project flag (0 for internally registered projects, 1 for external)
    meta.push({
      box: 'project-fields',
      field: 'fdpgx-localproject',
      value: proposal.registerInfo?.isInternalRegistration ? '0' : '1',
    });

    // Biosample
    const biosamples = proposal.userProject?.informationOnRequestedBioSamples?.biosamples;
    if (biosamples?.length > 0) {
      const biosampleTypes: string[] = [];
      const biosampleTypeDetails: string[] = [];
      const biosampleSampleCodes: BiosampleCode[] = [];

      biosamples.forEach((biosample) => {
        if (biosample?.type) biosampleTypes.push(biosample.type);
        if (biosample?.typeDetails) biosampleTypeDetails.push(biosample.typeDetails);
        if (biosample?.sampleCode) biosampleSampleCodes.push(...biosample.sampleCode);
      });

      meta.push(
        {
          box: 'project-fields',
          field: 'fdpgx-biosampletype',
          value: biosampleTypes,
        },
        {
          box: 'project-fields',
          field: 'fdpgx-biosampledetails',
          value: biosampleTypeDetails,
        },
        {
          box: 'project-fields',
          field: 'fdpgx-biosamplecode',
          value: biosampleSampleCodes,
        },
      );
    }

    if (proposal.publications && proposal.publications.length > 0) {
      const publicationTitles: string[] = proposal.publications
        .map((pub) => pub.title)
        .filter((title) => !!title) as string[];
      const publicationDOIs: string[] = proposal.publications.map((pub) => pub.doi).filter((doi) => !!doi) as string[];
      const publicationLinks: string[] = proposal.publications
        .map((pub) => pub.link)
        .filter((link) => !!link) as string[];

      if (publicationLinks.length > 0) {
        meta.push({
          box: 'project-fields',
          field: 'fdpgx-publicationslink',
          value: publicationLinks,
        });
      }
      if (publicationDOIs.length > 0) {
        meta.push({
          box: 'project-fields',
          field: 'fdpgx-publicationsdoi',
          value: publicationDOIs,
        });
      }

      if (publicationTitles.length > 0) {
        meta.push({
          box: 'project-fields',
          field: 'fdpgx-publicationstitle',
          value: publicationTitles,
        });
      }
    }

    if (proposal.reports && proposal.reports.length > 0) {
      // Limit to maximum 3 reports for registration proposals
      const reportsToSync = proposal.reports.slice(0, 3);
      reportsToSync.forEach((report, index) => {
        if (report.title) {
          meta.push({
            box: 'project-fields',
            field: `fdpgx-projectresults${index + 1}title`,
            value: report.title,
          });
        }
        if (report.content) {
          meta.push({
            box: 'project-fields',
            field: `fdpgx-projectresults${index + 1}content`,
            value: report.content,
          });
        }
      });

      if (reportAttachmentsPerReport.length > 0) {
        reportAttachmentsPerReport.forEach((attachmentIds, index) => {
          if (attachmentIds.length > 0) {
            meta.push({
              box: 'project-fields',
              field: `fdpgx-projectresults${index + 1}attachments`,
              value: attachmentIds.map((id) => id.toString()),
            });
          }
        });
      }
    }

    const featuredMediaId = getProjectCategoryMediaId(proposal.registerInfo?.projectCategory);
    if (featuredMediaId === undefined && proposal.registerInfo?.projectCategory) {
      this.logger.warn(
        `Project category "${proposal.registerInfo.projectCategory}" of ${proposal.projectAbbreviation} has no media ID; featured_media is not sent`,
      );
    }

    return {
      title: proposal.userProject?.generalProjectInformation?.projectTitle || proposal.projectAbbreviation,
      status: 'pending', // WordPress post status
      content: proposal.userProject?.projectDetails?.simpleProjectDescription || '',
      ...(featuredMediaId === undefined ? {} : { featured_media: featuredMediaId }),
      acpt: {
        meta,
      },
    };
  }

  private async handleSyncFailure(proposalId: string, error: unknown): Promise<void> {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    const proposal = await this.proposalModel.findById(proposalId);
    if (!proposal) {
      this.logger.error(`Proposal ${proposalId} not found when trying to mark sync as failed`);
      return;
    }

    if (!proposal.registerInfo) {
      proposal.registerInfo = {} as any;
    }
    proposal.registerInfo.syncStatus = SyncStatus.SyncFailed;
    proposal.registerInfo.lastSyncError = errorMessage;
    await proposal.save();
  }

  private async updateSyncStatus(proposalId: string, status: SyncStatus): Promise<void> {
    const proposal = await this.proposalModel.findById(proposalId);
    if (!proposal) {
      this.logger.error(`Proposal ${proposalId} not found when trying to update sync status`);
      return;
    }

    if (!proposal.registerInfo) {
      proposal.registerInfo = {} as any;
    }
    proposal.registerInfo.syncStatus = status;
    await proposal.save();
  }

  /**
   * Execute async functions with concurrency control
   * @param tasks Array of functions that return promises
   * @param concurrency Maximum number of concurrent executions
   * @returns Array of results in the same order as input tasks
   */
  private async syncWithConcurrency<T>(tasks: Array<() => Promise<T>>, concurrency: number): Promise<T[]> {
    const results: T[] = new Array(tasks.length);
    let currentIndex = 0;

    const worker = async () => {
      while (currentIndex < tasks.length) {
        const index = currentIndex++;
        results[index] = await tasks[index]();
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());

    await Promise.all(workers);

    return results;
  }

  private async findAndValidate(proposalId: string, user: IRequestUser): Promise<ProposalDocument> {
    const proposal = await this.proposalModel.findById(proposalId);

    if (!proposal) {
      throw new NotFoundException('Proposal not found');
    }

    if (proposal.type !== ProposalType.RegisteringForm) {
      throw new BadRequestException('Only registering forms can be synced');
    }

    this.validateFdpgPermissions(user);

    return proposal;
  }

  private validateFdpgPermissions(user: IRequestUser): void {
    if (!user.roles.includes(Role.FdpgMember) && !user.roles.includes(Role.DataSourceMember)) {
      throw new ForbiddenException('Only FDPG members can sync proposals');
    }
  }
}
