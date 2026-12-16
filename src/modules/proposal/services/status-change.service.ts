import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { ScheduleType } from '../../scheduler/enums/schedule-type.enum';
import { SchedulerService } from '../../scheduler/scheduler.service';
import { initChecklist } from '../dto/proposal/fdpg-checklist.dto';
import { ProposalStatus } from '../enums/proposal-status.enum';
import { Proposal, ProposalDocument } from '../schema/proposal.schema';
import { ProposalType } from '../enums/proposal-type.enum';
import { SyncStatus } from '../enums/sync-status.enum';
import { removeFdpgTasksForContracting, removeFdpgTasksForDataDelivery } from '../utils/add-fdpg-task.util';
import { setDueDate } from '../utils/due-date.util';
import {
  declineUnansweredConditions,
  declineUnselectedLocations,
  declineUnansweredContracts,
  excludeAllRequestedLocations,
} from '../utils/location-flow.util';
import { ProposalPdfService } from './proposal-pdf.service';
import { ProposalScheduleTypes } from 'src/modules/scheduler/types/schedule-event.types';
import { hasBeenInDataResearch, isReturnFromFinished } from '../utils/return-from-finished.util';
import { buildInitialProjectComponentNames } from '../utils/project-components.util';
import { ProjectComponent } from '../schema/sub-schema/project-component.schema';
import { setHandInVersion } from '../utils/hand-in-version.util';

@Injectable()
export class StatusChangeService {
  private readonly logger = new Logger(StatusChangeService.name);

  constructor(
    @InjectModel(Proposal.name)
    private proposalModel: Model<ProposalDocument>,
    private schedulerService: SchedulerService,
    private proposalPdfService: ProposalPdfService,
  ) {}

  async handleEffects(
    proposalAfterChanges: Proposal,
    oldStatus: ProposalStatus,
    user: IRequestUser,
    locationList?: string[],
  ): Promise<void> {
    if (proposalAfterChanges.status === oldStatus) {
      return;
    }
    if (isReturnFromFinished(oldStatus, proposalAfterChanges.status)) {
      await this.handleReturnFromFinished(proposalAfterChanges);
      return;
    }
    setDueDate(proposalAfterChanges);
    const scheduleTypesToAdd: ProposalScheduleTypes[] = [];
    const scheduleTypesToRemove: ProposalScheduleTypes[] = [];

    switch (proposalAfterChanges.status) {
      case ProposalStatus.Rework:
        scheduleTypesToRemove.push(ScheduleType.ReminderFdpgCheck);
        break;

      case ProposalStatus.FdpgCheck:
        // FDPG-6: a configured application gets 0.1 at its first hand-in; MII and old DIfE keep today's numbering.
        setHandInVersion(proposalAfterChanges);
        if (!proposalAfterChanges.fdpgChecklist)
          proposalAfterChanges.fdpgChecklist = initChecklist({
            isRegistrationLinkSent: false,
            depthCheck: false,
            initialViewing: false,
            ethicsCheck: false,
          });

        proposalAfterChanges.submittedAt = new Date();

        scheduleTypesToAdd.push(ScheduleType.ReminderFdpgCheck, ScheduleType.ParticipatingResearcherSummary);

        await this.proposalPdfService.fetchAndGenerateFeasibilityPdf(proposalAfterChanges, user);
        break;

      case ProposalStatus.LocationCheck:
        if (!proposalAfterChanges.projectComponents?.length) {
          proposalAfterChanges.projectComponents = buildInitialProjectComponentNames(proposalAfterChanges).map(
            (name) => ({ name, crossedOut: false }) as ProjectComponent,
          );
        }
        proposalAfterChanges.signedContracts = [];
        proposalAfterChanges.dizApprovedLocations = [];
        proposalAfterChanges.openDizConditionChecks = [];
        proposalAfterChanges.uacApprovedLocations = [];
        proposalAfterChanges.requestedButExcludedLocations = [];

        const requestedLocations = [...(proposalAfterChanges.userProject.addressees?.desiredLocations || [])];

        proposalAfterChanges.openDizChecks = requestedLocations;
        proposalAfterChanges.numberOfRequestedLocations = proposalAfterChanges.openDizChecks?.length || 0;

        proposalAfterChanges.statusChangeToLocationCheckAt = new Date();

        scheduleTypesToRemove.push(ScheduleType.ReminderFdpgCheck);
        scheduleTypesToAdd.push(
          ScheduleType.ReminderLocationCheck1,
          ScheduleType.ReminderLocationCheck2,
          ScheduleType.ReminderLocationCheck3,
          ScheduleType.ParticipatingResearcherSummary,
        );
        break;

      case ProposalStatus.Contracting:
        // Decline method needs to be at first
        declineUnansweredConditions(proposalAfterChanges, user);
        declineUnselectedLocations(proposalAfterChanges, user, locationList);

        proposalAfterChanges.requestedButExcludedLocations = [
          ...new Set([
            ...(proposalAfterChanges.requestedButExcludedLocations || []),
            ...(proposalAfterChanges.openDizChecks || []),
            ...(proposalAfterChanges.dizApprovedLocations || []),
            ...(proposalAfterChanges.signedContracts || []),
            ...(proposalAfterChanges.openDizConditionChecks || []),
          ]),
        ];

        proposalAfterChanges.uacApprovedLocations = (proposalAfterChanges.uacApprovedLocations || []).filter(
          (approvedLocation) => !proposalAfterChanges.requestedButExcludedLocations.includes(approvedLocation),
        );

        proposalAfterChanges.openDizChecks = [];
        proposalAfterChanges.dizApprovedLocations = [];
        proposalAfterChanges.signedContracts = [];

        proposalAfterChanges.numberOfApprovedLocations = proposalAfterChanges.uacApprovedLocations?.length || 0;
        removeFdpgTasksForContracting(proposalAfterChanges);

        scheduleTypesToRemove.push(
          ScheduleType.ReminderLocationCheck1,
          ScheduleType.ReminderLocationCheck2,
          ScheduleType.ReminderLocationCheck3,
        );
        scheduleTypesToAdd.push(ScheduleType.ParticipatingResearcherSummary);
        break;

      case ProposalStatus.ExpectDataDelivery:
        declineUnansweredContracts(proposalAfterChanges, user);

        proposalAfterChanges.requestedButExcludedLocations = [
          ...new Set([
            ...(proposalAfterChanges.requestedButExcludedLocations || []),
            ...(proposalAfterChanges.openDizChecks || []),
            ...(proposalAfterChanges.dizApprovedLocations || []),
            ...(proposalAfterChanges.uacApprovedLocations || []),
            ...(proposalAfterChanges.openDizConditionChecks || []),
          ]),
        ];
        proposalAfterChanges.openDizChecks = [];
        proposalAfterChanges.dizApprovedLocations = [];
        proposalAfterChanges.uacApprovedLocations = [];
        proposalAfterChanges.openDizConditionChecks = [];

        // We leave untouched: proposalAfterChanges.signedContracts

        proposalAfterChanges.numberOfSignedLocations = proposalAfterChanges.signedContracts?.length || 0;

        removeFdpgTasksForDataDelivery(proposalAfterChanges);
        scheduleTypesToAdd.push(ScheduleType.ParticipatingResearcherSummary);
        break;

      case ProposalStatus.DataResearch:
        if (oldStatus === ProposalStatus.FinishedProject) {
          proposalAfterChanges.statusBeforeFinish = undefined;
        }
        scheduleTypesToAdd.push(
          ScheduleType.ReminderResearcherPublications,
          ScheduleType.ParticipatingResearcherSummary,
        );
        break;

      case ProposalStatus.DataCorrupt:
        scheduleTypesToRemove.push(ScheduleType.ReminderResearcherPublications);
        break;

      case ProposalStatus.FinishedProject:
        // Validation allows FINISHED_PROJECT only from CONTRACTING, EXPECT_DATA_DELIVERY and DATA_RESEARCH.
        proposalAfterChanges.statusBeforeFinish = oldStatus;
        scheduleTypesToRemove.push(
          ScheduleType.ReminderResearcherPublications,
          ScheduleType.ReminderFinishedProject1,
          ScheduleType.ReminderFinishedProject2,
        );
        scheduleTypesToAdd.push(ScheduleType.ParticipatingResearcherSummary);
        break;

      case ProposalStatus.Published:
        scheduleTypesToRemove.push(ScheduleType.ReminderFdpgCheck);
        break;

      case ProposalStatus.ReadyToArchive:
      case ProposalStatus.Archived:
      case ProposalStatus.Draft:
        break;

      case ProposalStatus.Rejected:
        excludeAllRequestedLocations(proposalAfterChanges);
        await this.schedulerService.cancelEventsForProposal(proposalAfterChanges);
        scheduleTypesToAdd.push(ScheduleType.ParticipatingResearcherSummary);
        break;
    }

    await this.schedulerService.cancelEventsByTypesForProposal(proposalAfterChanges, scheduleTypesToRemove);
    await this.schedulerService.createEvents({ proposal: proposalAfterChanges, types: scheduleTypesToAdd });
  }

  // Update linked registering form's originalProposalStatus when application form status changes
  async updateLinkedRegistration(proposal: Proposal): Promise<void> {
    if (proposal.type !== ProposalType.ApplicationForm || !proposal.registerFormId) {
      return;
    }
    try {
      this.logger.log(
        `Updating registering form ${proposal.registerFormId} originalProposalStatus to ${proposal.status}`,
      );
      await this.proposalModel.updateOne(
        { _id: proposal.registerFormId },
        {
          $set: {
            'registerInfo.originalProposalStatus': proposal.status,
            'registerInfo.syncStatus': SyncStatus.OutOfSync,
          },
        },
      );
    } catch (error) {
      this.logger.error(
        `Failed to update registering form originalProposalStatus for ${proposal.registerFormId}: ${error.message}`,
      );
    }
  }

  // Back from FINISHED_PROJECT to CONTRACTING or EXPECT_DATA_DELIVERY. The entry effects of those
  // statuses must not run again: they re-decide every location and empty signedContracts. Only what
  // finishing changed is undone.
  private async handleReturnFromFinished(proposal: Proposal): Promise<void> {
    setDueDate(proposal, !!proposal.researcherSignedAt);
    proposal.statusBeforeFinish = undefined;

    const scheduleTypesToAdd: ProposalScheduleTypes[] = [ScheduleType.ParticipatingResearcherSummary];
    if (proposal.status === ProposalStatus.ExpectDataDelivery && hasBeenInDataResearch(proposal)) {
      scheduleTypesToAdd.push(ScheduleType.ReminderResearcherPublications);
    }
    await this.schedulerService.createEvents({ proposal, types: scheduleTypesToAdd });
  }
}
