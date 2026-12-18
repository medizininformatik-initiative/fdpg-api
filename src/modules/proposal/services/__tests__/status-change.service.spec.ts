import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/mongoose';
import { SchedulerService } from 'src/modules/scheduler/scheduler.service';
import { StatusChangeService } from '../status-change.service';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { Proposal, ProposalDocument } from '../../schema/proposal.schema';
import { ProposalType } from '../../enums/proposal-type.enum';
import { SyncStatus } from '../../enums/sync-status.enum';
import { HistoryEventType } from '../../enums/history-event.enum';
import { HistoryEvent } from '../../schema/sub-schema/history-event.schema';
import { setDueDate } from '../../utils/due-date.util';
import { ScheduleType } from 'src/modules/scheduler/enums/schedule-type.enum';
import {
  declineUnansweredConditions,
  declineUnselectedLocations,
  excludeAllRequestedLocations,
} from '../../utils/location-flow.util';
import { removeFdpgTasksForContracting, removeFdpgTasksForDataDelivery } from '../../utils/add-fdpg-task.util';
import { declineUnansweredContracts } from '../../utils/location-flow.util';
import { UacApproval } from '../../schema/sub-schema/uac-approval.schema';
import { initChecklist } from '../../dto/proposal/fdpg-checklist.dto';
import { ProposalPdfService } from '../proposal-pdf.service';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { DIFEProposalTypeOfUse, ProposalTypeOfUse } from '../../enums/proposal-type-of-use.enum';

jest.mock('../../utils/due-date.util', () => ({
  setDueDate: jest.fn(),
}));

jest.mock('../../utils/location-flow.util', () => ({
  declineUnansweredConditions: jest.fn(),
  declineUnselectedLocations: jest.fn(),
  declineUnansweredContracts: jest.fn(),
  excludeAllRequestedLocations: jest.fn(),
}));

jest.mock('../../utils/add-fdpg-task.util', () => ({
  removeFdpgTasksForContracting: jest.fn(),
  removeFdpgTasksForDataDelivery: jest.fn(),
}));

const request = {
  user: {
    userId: 'userId',
    firstName: 'firstName',
    lastName: 'lastName',
    fullName: 'fullName',
    email: 'info@appsfactory.de',
    username: 'username',
    email_verified: true,
    roles: [Role.Researcher],
    singleKnownRole: Role.Researcher,
    miiLocation: 'UKL',
    isFromLocation: false,
    isKnownLocation: true,
  },
} as FdpgRequest;

const proposalId = 'proposalId';
const proposalContent = {
  _id: proposalId,
  projectAbbreviation: 'projectAbbreviation',
  status: ProposalStatus.Draft,
  version: {
    mayor: 1,
    minor: 0,
  },
  userProject: {
    addressees: {
      desiredLocations: ['UKL'],
    },
  },
  requestedButExcludedLocations: [],
  openDizChecks: ['Charité', 'KC'],
  dizApprovedLocations: ['KUM', 'MHH'],
  openDizConditionChecks: ['CTK'],
  signedContracts: ['MRI', 'UKA'],
  uacApprovedLocations: ['UKAU', 'UKB'],
  uacApprovals: [{}] as UacApproval[],
};

const getProposalDocument = () => {
  const proposalDocument = {
    ...proposalContent,
  };
  return proposalDocument as any as ProposalDocument;
};

describe('StatusChangeService', () => {
  let statusChangeService: StatusChangeService;
  let proposalPdfService: ProposalPdfService;

  let schedulerService: jest.Mocked<SchedulerService>;
  const proposalModel = { updateOne: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StatusChangeService,
        {
          provide: getModelToken(Proposal.name),
          useValue: proposalModel,
        },
        {
          provide: SchedulerService,
          useValue: {
            cancelEventsByTypesForProposal: jest.fn(),
            createEvents: jest.fn(),
            cancelEventsForProposal: jest.fn(),
          },
        },
        {
          provide: ProposalPdfService,
          useValue: {
            fetchAndGenerateFeasibilityPdf: jest.fn(),
          },
        },
      ],
      imports: [],
    }).compile();

    statusChangeService = module.get<StatusChangeService>(StatusChangeService);
    schedulerService = module.get<SchedulerService>(SchedulerService) as jest.Mocked<SchedulerService>;
    proposalPdfService = module.get<ProposalPdfService>(ProposalPdfService) as jest.Mocked<ProposalPdfService>;
  });

  it('should be defined', () => {
    expect(statusChangeService).toBeDefined();
  });

  describe('handleEffects', () => {
    it('should do nothing for the same status', async () => {
      const oldStatus = ProposalStatus.Draft;
      const proposalDocument = getProposalDocument();
      proposalDocument.status = ProposalStatus.Draft;

      await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

      expect(setDueDate).not.toHaveBeenCalled();
    });

    describe(ProposalStatus.Rework, () => {
      it('should handle the new status correctly', async () => {
        const oldStatus = ProposalStatus.FdpgCheck;
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.Rework;

        await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

        expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
        expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, [
          ScheduleType.ReminderFdpgCheck,
        ]);
        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [],
        });
      });
    });

    describe(ProposalStatus.FdpgCheck, () => {
      it('should handle the new status correctly', async () => {
        const oldStatus = ProposalStatus.Rework;
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.FdpgCheck;

        await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

        expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
        expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, []);
        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [ScheduleType.ReminderFdpgCheck, ScheduleType.ParticipatingResearcherSummary],
        });

        expect(proposalDocument.version.mayor).toBe(2);
        expect(proposalDocument.version.minor).toBe(0);
        expect(proposalDocument.submittedAt).toBeDefined();
        expect(proposalDocument.fdpgChecklist).toEqual({
          ...initChecklist(),
        });
        expect(proposalPdfService.fetchAndGenerateFeasibilityPdf).toHaveBeenCalledTimes(1);
      });
    });

    describe(ProposalStatus.LocationCheck, () => {
      test.each([true, false])(
        'should handle the new status correctly (allLocations: %s)',
        async (allLocations: boolean) => {
          const oldStatus = ProposalStatus.FdpgCheck;
          const proposalDocument = getProposalDocument();
          proposalDocument.status = ProposalStatus.LocationCheck;
          const locationsRequested = allLocations ? [] : ['UKL'];
          proposalContent.userProject.addressees.desiredLocations = [...locationsRequested];

          await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

          expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
          expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, [
            ScheduleType.ReminderFdpgCheck,
          ]);
          expect(schedulerService.createEvents).toHaveBeenCalledWith({
            proposal: proposalDocument,
            types: [
              ScheduleType.ReminderLocationCheck1,
              ScheduleType.ReminderLocationCheck2,
              ScheduleType.ReminderLocationCheck3,
              ScheduleType.ParticipatingResearcherSummary,
            ],
          });

          expect(proposalDocument.signedContracts).toEqual([]);
          expect(proposalDocument.dizApprovedLocations).toEqual([]);
          expect(proposalDocument.uacApprovedLocations).toEqual([]);
          expect(proposalDocument.requestedButExcludedLocations).toEqual([]);
          expect(proposalDocument.openDizChecks).toEqual([...locationsRequested]);
          expect(proposalDocument.numberOfRequestedLocations).toBe(proposalDocument.openDizChecks.length);
          expect(proposalDocument.statusChangeToLocationCheckAt).toBeDefined();
        },
      );

      it('seeds the project components from the types of use', async () => {
        const proposalDocument = {
          ...getProposalDocument(),
          status: ProposalStatus.LocationCheck,
          selectedDataSources: [PlatformIdentifier.Mii, PlatformIdentifier.LegacyDife],
          userProject: {
            addressees: { desiredLocations: ['UKL'] },
            typeOfUse: {
              usage: [ProposalTypeOfUse.Biosample, ProposalTypeOfUse.Distributed],
              difeUsage: [DIFEProposalTypeOfUse.DATA_SHIELD],
            },
          },
        } as any as ProposalDocument;

        await statusChangeService.handleEffects(proposalDocument, ProposalStatus.FdpgCheck, request.user);

        expect(proposalDocument.projectComponents).toEqual([
          { name: 'Analyzes are distributed', crossedOut: false },
          { name: 'Biological samples are analysed', crossedOut: false },
          { name: 'DataSHIELD', crossedOut: false },
        ]);
      });

      it('keeps an existing list', async () => {
        const existing = [{ _id: 'componentId', name: 'Kept', crossedOut: true }];
        const proposalDocument = {
          ...getProposalDocument(),
          status: ProposalStatus.LocationCheck,
          projectComponents: existing,
          userProject: {
            addressees: { desiredLocations: ['UKL'] },
            typeOfUse: { usage: [ProposalTypeOfUse.Distributed] },
          },
        } as any as ProposalDocument;

        await statusChangeService.handleEffects(proposalDocument, ProposalStatus.FdpgCheck, request.user);

        expect(proposalDocument.projectComponents).toBe(existing);
      });

      it('stores an empty list when the project has no types of use', async () => {
        const proposalDocument = {
          ...getProposalDocument(),
          status: ProposalStatus.LocationCheck,
          userProject: { addressees: { desiredLocations: ['UKL'] }, typeOfUse: { usage: [], difeUsage: [] } },
        } as any as ProposalDocument;

        await statusChangeService.handleEffects(proposalDocument, ProposalStatus.FdpgCheck, request.user);

        expect(proposalDocument.projectComponents).toEqual([]);
      });
    });

    describe('project components outside LOCATION_CHECK', () => {
      test.each([
        [ProposalStatus.FdpgCheck, ProposalStatus.Draft],
        [ProposalStatus.Rework, ProposalStatus.FdpgCheck],
        [ProposalStatus.Contracting, ProposalStatus.LocationCheck],
        [ProposalStatus.ExpectDataDelivery, ProposalStatus.Contracting],
        [ProposalStatus.Rejected, ProposalStatus.LocationCheck],
        [ProposalStatus.FinishedProject, ProposalStatus.DataResearch],
        [ProposalStatus.Contracting, ProposalStatus.FinishedProject],
      ])('leaves the field alone when moving to %s from %s', async (newStatus, oldStatus) => {
        const withList = {
          ...getProposalDocument(),
          status: newStatus,
          projectComponents: [{ _id: 'componentId', name: 'Kept', crossedOut: false }],
          userProject: { addressees: { desiredLocations: [] }, typeOfUse: { usage: [ProposalTypeOfUse.Distributed] } },
        } as any as ProposalDocument;
        const withoutList = {
          ...getProposalDocument(),
          status: newStatus,
          userProject: { addressees: { desiredLocations: [] }, typeOfUse: { usage: [ProposalTypeOfUse.Distributed] } },
        } as any as ProposalDocument;

        await statusChangeService.handleEffects(withList, oldStatus, request.user);
        await statusChangeService.handleEffects(withoutList, oldStatus, request.user);

        expect(withList.projectComponents).toEqual([{ _id: 'componentId', name: 'Kept', crossedOut: false }]);
        expect(withoutList.projectComponents).toBeUndefined();
      });
    });

    describe(ProposalStatus.Contracting, () => {
      it('should handle the new status correctly', async () => {
        const oldStatus = ProposalStatus.LocationCheck;
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.Contracting;

        await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user, ['UKAU']);

        expect(setDueDate).toHaveBeenCalledWith(proposalDocument);

        expect(proposalDocument.openDizChecks).toEqual([]);
        expect(proposalDocument.dizApprovedLocations).toEqual([]);
        expect(proposalDocument.signedContracts).toEqual([]);

        expect(proposalDocument.uacApprovedLocations).toEqual(['UKAU', 'UKB']);
        expect(proposalDocument.requestedButExcludedLocations).toEqual([
          'Charité',
          'KC',
          'KUM',
          'MHH',
          'MRI',
          'UKA',
          'CTK',
        ]);

        expect(proposalDocument.numberOfApprovedLocations).toBe(proposalDocument.uacApprovedLocations.length);

        expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, [
          ScheduleType.ReminderLocationCheck1,
          ScheduleType.ReminderLocationCheck2,
          ScheduleType.ReminderLocationCheck3,
        ]);
        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [ScheduleType.ParticipatingResearcherSummary],
        });

        expect(declineUnansweredConditions).toHaveBeenCalledWith(
          expect.objectContaining({ _id: proposalId }),
          request.user,
        );
        expect(declineUnselectedLocations).toHaveBeenCalledWith(
          expect.objectContaining({ _id: proposalId }),
          request.user,
          ['UKAU'],
        );
        expect(removeFdpgTasksForContracting).toHaveBeenCalledWith(expect.objectContaining({ _id: proposalId }));
      });
    });

    describe(ProposalStatus.ExpectDataDelivery, () => {
      it('should handle the new status correctly', async () => {
        const oldStatus = ProposalStatus.Contracting;
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.ExpectDataDelivery;

        await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

        expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
        expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, []);
        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [ScheduleType.ParticipatingResearcherSummary],
        });

        expect(declineUnansweredContracts).toHaveBeenCalledWith(
          expect.objectContaining({ _id: proposalId }),
          request.user,
        );
        expect(removeFdpgTasksForDataDelivery).toHaveBeenCalledWith(expect.objectContaining({ _id: proposalId }));

        expect(proposalDocument.openDizChecks).toEqual([]);
        expect(proposalDocument.dizApprovedLocations).toEqual([]);
        expect(proposalDocument.uacApprovedLocations).toEqual([]);
        expect(proposalDocument.signedContracts).toEqual(['MRI', 'UKA']);
        expect(proposalDocument.requestedButExcludedLocations).toEqual([
          'Charité',
          'KC',
          'KUM',
          'MHH',
          'UKAU',
          'UKB',
          'CTK',
        ]);

        expect(proposalDocument.numberOfSignedLocations).toBe(proposalDocument.signedContracts.length);
      });
    });

    describe(ProposalStatus.DataResearch, () => {
      it('should handle the new status correctly', async () => {
        const oldStatus = ProposalStatus.ExpectDataDelivery;
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.DataResearch;

        await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

        expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
        expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, []);
        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [ScheduleType.ReminderResearcherPublications, ScheduleType.ParticipatingResearcherSummary],
        });
      });

      it('re-adds the publication reminder and the summary when coming back from FINISHED_PROJECT', async () => {
        const oldStatus = ProposalStatus.FinishedProject;
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.DataResearch;

        await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

        expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
        expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, []);
        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [ScheduleType.ReminderResearcherPublications, ScheduleType.ParticipatingResearcherSummary],
        });
        expect(declineUnselectedLocations).not.toHaveBeenCalled();
        expect(declineUnansweredContracts).not.toHaveBeenCalled();
      });

      it('clears the stored origin when coming back from FINISHED_PROJECT', async () => {
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.DataResearch;
        proposalDocument.statusBeforeFinish = ProposalStatus.DataResearch;

        await statusChangeService.handleEffects(proposalDocument, ProposalStatus.FinishedProject, request.user);

        expect(proposalDocument.statusBeforeFinish).toBeUndefined();
      });

      it('keeps any stored origin when coming from EXPECT_DATA_DELIVERY', async () => {
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.DataResearch;
        proposalDocument.statusBeforeFinish = ProposalStatus.Contracting;

        await statusChangeService.handleEffects(proposalDocument, ProposalStatus.ExpectDataDelivery, request.user);

        expect(proposalDocument.statusBeforeFinish).toBe(ProposalStatus.Contracting);
      });
    });

    describe(ProposalStatus.DataCorrupt, () => {
      it('should handle the new status correctly', async () => {
        const oldStatus = ProposalStatus.DataResearch;
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.DataCorrupt;

        await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

        expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
        expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, [
          ScheduleType.ReminderResearcherPublications,
        ]);
        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [],
        });
      });
    });

    describe(ProposalStatus.FinishedProject, () => {
      it('should handle the new status correctly', async () => {
        const oldStatus = ProposalStatus.DataResearch;
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.FinishedProject;

        await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

        expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
        expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, [
          ScheduleType.ReminderResearcherPublications,
          ScheduleType.ReminderFinishedProject1,
          ScheduleType.ReminderFinishedProject2,
        ]);
        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [ScheduleType.ParticipatingResearcherSummary],
        });
      });

      test.each([ProposalStatus.Contracting, ProposalStatus.ExpectDataDelivery, ProposalStatus.DataResearch])(
        'stores %s as the origin and keeps the schedule changes',
        async (oldStatus) => {
          const proposalDocument = getProposalDocument();
          proposalDocument.status = ProposalStatus.FinishedProject;

          await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

          expect(proposalDocument.statusBeforeFinish).toBe(oldStatus);
          expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
          expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, [
            ScheduleType.ReminderResearcherPublications,
            ScheduleType.ReminderFinishedProject1,
            ScheduleType.ReminderFinishedProject2,
          ]);
          expect(schedulerService.createEvents).toHaveBeenCalledWith({
            proposal: proposalDocument,
            types: [ScheduleType.ParticipatingResearcherSummary],
          });
        },
      );
    });

    describe('return from FINISHED_PROJECT', () => {
      const historyWith = (...types: HistoryEventType[]) => types.map((type) => ({ type }) as HistoryEvent);

      test.each([
        [ProposalStatus.Contracting, new Date('2026-01-25T10:00:00.000Z'), true],
        [ProposalStatus.Contracting, undefined, false],
        [ProposalStatus.ExpectDataDelivery, new Date('2026-01-25T10:00:00.000Z'), true],
      ])(
        'to %s keeps the contract and sets the deadline with researcherSignedAt %p',
        async (newStatus, researcherSignedAt, expectedFlag) => {
          const proposalDocument = getProposalDocument();
          proposalDocument.status = newStatus;
          proposalDocument.statusBeforeFinish = newStatus;
          proposalDocument.researcherSignedAt = researcherSignedAt;
          proposalDocument.history = historyWith(HistoryEventType.ProposalContracting);
          const signedContracts = [...proposalDocument.signedContracts];
          const uacApprovedLocations = [...proposalDocument.uacApprovedLocations];

          await statusChangeService.handleEffects(proposalDocument, ProposalStatus.FinishedProject, request.user);

          expect(setDueDate).toHaveBeenCalledTimes(1);
          expect(setDueDate).toHaveBeenCalledWith(proposalDocument, expectedFlag);
          expect(proposalDocument.statusBeforeFinish).toBeUndefined();
          expect(proposalDocument.signedContracts).toEqual(signedContracts);
          expect(proposalDocument.uacApprovedLocations).toEqual(uacApprovedLocations);
          expect(declineUnansweredConditions).not.toHaveBeenCalled();
          expect(declineUnselectedLocations).not.toHaveBeenCalled();
          expect(declineUnansweredContracts).not.toHaveBeenCalled();
          expect(removeFdpgTasksForContracting).not.toHaveBeenCalled();
          expect(removeFdpgTasksForDataDelivery).not.toHaveBeenCalled();
          expect(schedulerService.cancelEventsByTypesForProposal).not.toHaveBeenCalled();
          expect(schedulerService.cancelEventsForProposal).not.toHaveBeenCalled();
          expect(schedulerService.createEvents).toHaveBeenCalledTimes(1);
          expect(schedulerService.createEvents).toHaveBeenCalledWith({
            proposal: proposalDocument,
            types: [ScheduleType.ParticipatingResearcherSummary],
          });
        },
      );

      it('to EXPECT_DATA_DELIVERY re-creates the publication reminder after DATA_RESEARCH', async () => {
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.ExpectDataDelivery;
        proposalDocument.history = historyWith(
          HistoryEventType.ProposalDataResearch,
          HistoryEventType.ProposalFinished,
        );

        await statusChangeService.handleEffects(proposalDocument, ProposalStatus.FinishedProject, request.user);

        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [ScheduleType.ParticipatingResearcherSummary, ScheduleType.ReminderResearcherPublications],
        });
      });

      it('to CONTRACTING never creates the publication reminder', async () => {
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.Contracting;
        proposalDocument.history = historyWith(HistoryEventType.ProposalDataResearch);

        await statusChangeService.handleEffects(proposalDocument, ProposalStatus.FinishedProject, request.user);

        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [ScheduleType.ParticipatingResearcherSummary],
        });
      });
    });

    describe(`${ProposalStatus.ReadyToArchive} ${ProposalStatus.Archived} ${ProposalStatus.Draft} `, () => {
      test.each([ProposalStatus.ReadyToArchive, ProposalStatus.Archived, ProposalStatus.Draft])(
        'should handle the new status correctly',
        async (newStatus) => {
          const oldStatus = ProposalStatus.DataResearch;
          const proposalDocument = getProposalDocument();
          proposalDocument.status = newStatus;

          await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

          expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
          expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, []);
          expect(schedulerService.createEvents).toHaveBeenCalledWith({
            proposal: proposalDocument,
            types: [],
          });
        },
      );

      it('keeps the stored origin on READY_TO_ARCHIVE', async () => {
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.ReadyToArchive;
        proposalDocument.statusBeforeFinish = ProposalStatus.Contracting;

        await statusChangeService.handleEffects(proposalDocument, ProposalStatus.FinishedProject, request.user);

        expect(proposalDocument.statusBeforeFinish).toBe(ProposalStatus.Contracting);
      });
    });

    describe(ProposalStatus.Rejected, () => {
      it('should handle the new status correctly', async () => {
        const oldStatus = ProposalStatus.FdpgCheck;
        const proposalDocument = getProposalDocument();
        proposalDocument.status = ProposalStatus.Rejected;

        await statusChangeService.handleEffects(proposalDocument, oldStatus, request.user);

        expect(setDueDate).toHaveBeenCalledWith(proposalDocument);
        expect(schedulerService.cancelEventsByTypesForProposal).toHaveBeenCalledWith(proposalDocument, []);
        expect(schedulerService.createEvents).toHaveBeenCalledWith({
          proposal: proposalDocument,
          types: [ScheduleType.ParticipatingResearcherSummary],
        });

        expect(excludeAllRequestedLocations).toHaveBeenCalledWith(proposalDocument);
        expect(schedulerService.cancelEventsForProposal).toHaveBeenCalledWith(proposalDocument);
      });
    });
  });

  describe('updateLinkedRegistration', () => {
    const applicationForm = (overrides: Partial<Proposal> = {}) =>
      ({
        _id: proposalId,
        type: ProposalType.ApplicationForm,
        status: ProposalStatus.FinishedProject,
        registerFormId: 'registration-1',
        ...overrides,
      }) as Proposal;

    it('marks the linked registration out of sync with the new status', async () => {
      await statusChangeService.updateLinkedRegistration(applicationForm());

      expect(proposalModel.updateOne).toHaveBeenCalledWith(
        { _id: 'registration-1' },
        {
          $set: {
            'registerInfo.originalProposalStatus': ProposalStatus.FinishedProject,
            'registerInfo.syncStatus': SyncStatus.OutOfSync,
          },
        },
      );
    });

    it('does nothing without a linked registration', async () => {
      await statusChangeService.updateLinkedRegistration(applicationForm({ registerFormId: undefined }));

      expect(proposalModel.updateOne).not.toHaveBeenCalled();
    });

    it('does nothing for a registering form', async () => {
      await statusChangeService.updateLinkedRegistration(applicationForm({ type: ProposalType.RegisteringForm }));

      expect(proposalModel.updateOne).not.toHaveBeenCalled();
    });

    it('logs and does not throw when the update fails', async () => {
      proposalModel.updateOne.mockRejectedValueOnce(new Error('connection lost'));
      const logError = jest.spyOn(statusChangeService['logger'], 'error').mockImplementation(() => undefined);

      await expect(statusChangeService.updateLinkedRegistration(applicationForm())).resolves.toBeUndefined();

      expect(logError).toHaveBeenCalledWith(expect.stringContaining('connection lost'));
    });
  });
});
