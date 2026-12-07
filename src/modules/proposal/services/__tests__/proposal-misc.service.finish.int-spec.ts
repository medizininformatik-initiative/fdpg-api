import { describeWithMongo, MongoTestContext } from 'src/test/mongo-test.helper';
import { Model } from 'mongoose';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Location, LocationSchema } from 'src/modules/location/schema/location.schema';
import { Proposal, ProposalDocument, getProposalSchemaFactory } from '../../schema/proposal.schema';
import { Schedule, ScheduleSchema } from 'src/modules/scheduler/schema/schedule.schema';
import { ProposalCrudService } from '../proposal-crud.service';
import { EventEngineService } from 'src/modules/event-engine/event-engine.service';
import { StatusChangeService } from '../status-change.service';
import { ProposalFormService } from 'src/modules/proposal-form/proposal-form.service';
import { ProposalSyncService } from '../proposal-sync.service';
import { ProposalMiscService } from '../proposal-misc.service';
import { ProposalPdfService } from '../proposal-pdf.service';
import { SchedulerService } from 'src/modules/scheduler/scheduler.service';
import { ScheduleProcessorService } from 'src/modules/scheduler/schedule-processor.service';
import { KeycloakService } from 'src/modules/user/keycloak.service';
import { StorageService } from 'src/modules/storage/storage.service';
import { ProposalDownloadService } from '../proposal-download.service';
import { ProposalUploadService } from '../proposal-upload.service';
import { FeasibilityService } from 'src/modules/feasibility/feasibility.service';
import { LocationService } from 'src/modules/location/service/location.service';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { ProposalType } from '../../enums/proposal-type.enum';
import { HistoryEventType } from '../../enums/history-event.enum';
import { FdpgTaskType } from '../../enums/fdpg-task-type.enum';
import { ParticipantRoleType } from '../../enums/participant-role-type.enum';
import { DeliveryAcceptance } from '../../enums/data-delivery.enum';
import { DeliveryInfoStatus } from '../../enums/delivery-info-status.enum';
import { SyncStatus } from '../../enums/sync-status.enum';
import { PanelQuery } from '../../enums/panel-query.enum';
import { defaultDueDateValues } from '../../enums/due-date.enum';
import { ScheduleType } from 'src/modules/scheduler/enums/schedule-type.enum';
import { getDueDateForDataResearch, getDueDateForLocationContracting } from '../../utils/due-date.util';
import { getFilterForDiz } from '../../utils/proposal-filter/diz/diz-filter.util';
import { getFilterForUac } from '../../utils/proposal-filter/uac/uac-filter.util';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';

const mockEventEngineService = {
  handleProposalStatusChange: jest.fn().mockResolvedValue(undefined),
};

const mockScheduleProcessorService = {
  scheduleNextFetchAndProcess: jest.fn().mockResolvedValue(undefined),
};

const mockProposalPdfService = {
  createProposalPdf: jest.fn().mockResolvedValue(undefined),
  fetchAndGenerateFeasibilityPdf: jest.fn().mockResolvedValue(undefined),
};

// Filled in beforeEach, once the model exists.
const mockProposalCrudService: Partial<Record<keyof ProposalCrudService, unknown>> = {};

describeWithMongo(
  'ProposalMiscServiceFinishIT',
  [
    MongooseModule.forFeatureAsync([
      {
        name: Location.name,
        useFactory: () => LocationSchema,
      },
      {
        name: Proposal.name,
        useFactory: getProposalSchemaFactory,
        inject: [getModelToken(Location.name)],
      },
    ]),
    MongooseModule.forFeature([{ name: Schedule.name, schema: ScheduleSchema }]),
    ProposalMiscService,
    StatusChangeService,
    SchedulerService,
    { provide: ProposalCrudService, useValue: mockProposalCrudService },
    { provide: ScheduleProcessorService, useValue: mockScheduleProcessorService },
    { provide: EventEngineService, useValue: mockEventEngineService },
    { provide: ProposalPdfService, useValue: mockProposalPdfService },
    { provide: KeycloakService, useValue: {} },
    { provide: ProposalFormService, useValue: {} },
    { provide: StorageService, useValue: {} },
    { provide: ProposalDownloadService, useValue: {} },
    { provide: ProposalUploadService, useValue: {} },
    { provide: FeasibilityService, useValue: {} },
    { provide: LocationService, useValue: {} },
    { provide: ProposalSyncService, useValue: {} },
  ],
  (getContext) => {
    let context: MongoTestContext;
    let proposalMiscService: ProposalMiscService;
    let schedulerService: SchedulerService;
    let proposalModel: Model<ProposalDocument>;
    let locationModel: Model<Location>;
    let scheduleModel: Model<Schedule>;

    const fdpgUser = {
      userId: 'fdpg-1',
      firstName: 'Fdpg',
      lastName: 'Member',
      fullName: 'Fdpg Member',
      email: 'fdpg@example.org',
      username: 'fdpg',
      roles: [Role.FdpgMember],
      singleKnownRole: Role.FdpgMember,
    } as IRequestUser;

    const siteUser = (role: Role.DizMember | Role.UacMember, miiLocation: string) =>
      ({
        userId: `${role}-${miiLocation}`,
        email: `${role}-${miiLocation}@example.org`,
        roles: [role],
        singleKnownRole: role,
        miiLocation,
        isFromLocation: true,
        isKnownLocation: true,
      }) as IRequestUser;

    const historyEntry = (type: HistoryEventType) => ({
      type,
      owner: { id: 'fdpg-1', firstName: 'Fdpg', lastName: 'Member', email: 'fdpg@example.org' },
      proposalVersion: { mayor: 1, minor: 0 },
      data: {},
      createdAt: new Date('2026-01-10T10:00:00.000Z'),
    });

    const userProject = () => {
      const desiredStartTime = new Date();
      desiredStartTime.setFullYear(desiredStartTime.getFullYear() + 1);
      return { generalProjectInformation: { desiredStartTime, projectDuration: 12 } };
    };

    let abbreviationCounter = 0;
    const baseFixture = () => ({
      projectAbbreviation: `FINISH-${++abbreviationCounter}`,
      type: ProposalType.ApplicationForm,
      ownerId: 'owner-1',
      ownerName: 'Ada Researcher',
      owner: { id: 'owner-1', firstName: 'Ada', lastName: 'Researcher', email: 'ada@example.org' },
      version: { mayor: 1, minor: 0 },
      participants: [
        {
          researcher: { firstName: 'Bo', lastName: 'Scientist', email: 'bo@example.org' },
          participantRole: { role: ParticipantRoleType.Researcher },
        },
      ],
      userProject: userProject(),
      history: [
        historyEntry(HistoryEventType.ProposalLocationCheck),
        historyEntry(HistoryEventType.ProposalContracting),
      ],
    });

    const signedApproval = (location: string) => ({
      location,
      dataAmount: 1000,
      isContractSigned: true,
      signedAt: new Date('2026-02-01T10:00:00.000Z'),
      signedByOwnerId: `diz-${location}`,
    });

    const contractingFixture = () => {
      const contractingDeadline = getDueDateForLocationContracting();
      return {
        ...baseFixture(),
        status: ProposalStatus.Contracting,
        signedContracts: ['UKT'],
        uacApprovedLocations: ['UKF'],
        uacApprovals: [signedApproval('UKT'), { location: 'UKF', dataAmount: 1000, isContractSigned: false }],
        conditionalApprovals: [
          {
            location: 'UKF',
            isAccepted: true,
            dataAmount: 1000,
            reviewedAt: new Date('2026-01-20T10:00:00.000Z'),
            reviewedByOwnerId: 'diz-UKF',
          },
        ],
        numberOfApprovedLocations: 2,
        totalContractedDataAmount: 1000,
        researcherSignedAt: new Date('2026-01-25T10:00:00.000Z'),
        contractAcceptedByResearcher: true,
        deadlines: { ...defaultDueDateValues, DUE_DAYS_LOCATION_CONTRACTING: contractingDeadline },
        dueDateForStatus: contractingDeadline,
        openFdpgTasks: [{ _id: 'task-condition-ukf', type: FdpgTaskType.ConditionApproval }],
        openFdpgTasksCount: 1,
      };
    };

    const deliveryFixture = () => {
      const deliveryDeadline = new Date();
      deliveryDeadline.setDate(deliveryDeadline.getDate() + 14);
      deliveryDeadline.setHours(12, 0, 0, 0);
      const fixture = baseFixture();
      return {
        ...fixture,
        status: ProposalStatus.ExpectDataDelivery,
        signedContracts: ['UKT', 'UKF'],
        uacApprovals: [signedApproval('UKT'), signedApproval('UKF')],
        numberOfApprovedLocations: 2,
        numberOfSignedLocations: 2,
        totalContractedDataAmount: 2000,
        researcherSignedAt: new Date('2026-01-25T10:00:00.000Z'),
        contractAcceptedByResearcher: true,
        isContractingComplete: true,
        deadlines: { ...defaultDueDateValues, DUE_DAYS_EXPECT_DATA_DELIVERY: deliveryDeadline },
        dueDateForStatus: deliveryDeadline,
        dataDelivery: {
          dataManagementSite: 'UKT',
          acceptance: DeliveryAcceptance.ACCEPTED,
          deliveryInfos: [
            {
              name: 'Delivery 1',
              deliveryDate: new Date('2026-03-01T09:00:00.000Z'),
              status: DeliveryInfoStatus.PENDING,
              dms: 'UKT',
              manualEntry: true,
              subDeliveries: [{ location: 'UKT' }, { location: 'UKF' }],
            },
          ],
        },
        history: [
          ...fixture.history,
          historyEntry(HistoryEventType.ProposalDataDelivery),
          historyEntry(HistoryEventType.ProposalDataResearch),
          historyEntry(HistoryEventType.ProposalDataDelivery),
        ],
      };
    };

    const researchFixture = () => {
      const fixture = { ...deliveryFixture(), status: ProposalStatus.DataResearch };
      fixture.history = fixture.history.slice(0, -1);
      return { ...fixture, dueDateForStatus: getDueDateForDataResearch(fixture as unknown as Proposal) };
    };

    const insert = async (fixture: object, withPublicationReminder = false) => {
      const document = await proposalModel.create(fixture);
      if (withPublicationReminder) {
        await schedulerService.createEvents({
          proposal: document,
          types: [ScheduleType.ReminderResearcherPublications],
        });
        await document.save();
      }
      return document._id.toString();
    };

    const readDocument = (id: string) => proposalModel.findById(id).lean().exec();

    const readSchedules = async (id: string) =>
      (await scheduleModel.find({ referenceDocumentId: id }).lean().exec())
        .filter((schedule) => schedule.type !== ScheduleType.ParticipatingResearcherSummary)
        .map((schedule) => ({ type: schedule.type, dueAfter: schedule.dueAfter }))
        .sort((a, b) => a.type.localeCompare(b.type));

    // Every save stamps updatedAt, also on the data delivery and its entries (their pre-save hooks).
    const withoutUpdatedAt = (value: unknown): unknown => {
      if (Array.isArray(value)) {
        return value.map(withoutUpdatedAt);
      }
      if (value && typeof value === 'object' && value.constructor === Object) {
        return Object.fromEntries(
          Object.entries(value)
            .filter(([key]) => key !== 'updatedAt')
            .map(([key, entry]) => [key, withoutUpdatedAt(entry)]),
        );
      }
      return value;
    };

    // Fields the round trip may change on purpose: the save bookkeeping, the history, the schedule links
    // and the finish deadline, which finishing fills and declining leaves, as it always has.
    const comparable = (document: Record<string, any>) => {
      const rest: Record<string, any> = { ...document, deadlines: { ...document.deadlines } };
      delete rest.__v;
      delete rest.history;
      delete rest.scheduledEvents;
      delete rest.deadlines.DUE_DAYS_FINISHED_PROJECT;
      return withoutUpdatedAt(rest);
    };

    const locationDecisionEntries = [
      HistoryEventType.FdpgApprovedLocationRemoved,
      HistoryEventType.UacConditionDecline,
      HistoryEventType.ContractSystemRejected,
    ];

    beforeEach(async () => {
      context = getContext();
      proposalMiscService = context.app.get(ProposalMiscService);
      schedulerService = context.app.get(SchedulerService);
      proposalModel = context.app.get<Model<ProposalDocument>>(getModelToken(Proposal.name));
      locationModel = context.app.get<Model<Location>>(getModelToken(Location.name));
      scheduleModel = context.app.get<Model<Schedule>>(getModelToken(Schedule.name));

      mockProposalCrudService.findDocument = (id: string) => proposalModel.findById(id);
      jest.clearAllMocks();

      await locationModel.create(
        ['UKT', 'UKF'].map((id) => ({
          _id: id,
          externalCode: id,
          display: id,
          consortium: 'consortium',
          dataIntegrationCenter: true,
          dataManagementCenter: id === 'UKT',
          deprecated: false,
        })),
      );
    });

    describe.each([
      {
        origin: ProposalStatus.Contracting,
        fixture: contractingFixture,
        withPublicationReminder: false,
        wrongOrigin: ProposalStatus.DataResearch,
        returnEntry: HistoryEventType.ProposalContracting,
        statusEmails: 1,
      },
      {
        origin: ProposalStatus.ExpectDataDelivery,
        fixture: deliveryFixture,
        withPublicationReminder: true,
        wrongOrigin: ProposalStatus.DataResearch,
        returnEntry: HistoryEventType.ProposalDataDelivery,
        statusEmails: 1,
      },
      {
        origin: ProposalStatus.DataResearch,
        fixture: researchFixture,
        withPublicationReminder: true,
        wrongOrigin: ProposalStatus.Contracting,
        returnEntry: HistoryEventType.ProposalDataResearch,
        statusEmails: 2,
      },
    ])('finishing from $origin and declining', (scenario) => {
      it('brings the project back exactly as it was', async () => {
        const id = await insert(scenario.fixture(), scenario.withPublicationReminder);
        const before = await readDocument(id);
        const schedulesBefore = await readSchedules(id);

        await proposalMiscService.setStatus(id, ProposalStatus.FinishedProject, fdpgUser);

        const finished = await readDocument(id);
        expect(finished.status).toBe(ProposalStatus.FinishedProject);
        expect(finished.statusBeforeFinish).toBe(scenario.origin);
        expect(mockEventEngineService.handleProposalStatusChange).toHaveBeenCalledTimes(1);

        await expect(proposalMiscService.setStatus(id, scenario.wrongOrigin, fdpgUser)).rejects.toThrow();
        expect(await readDocument(id)).toEqual(finished);

        await proposalMiscService.setStatus(id, scenario.origin, fdpgUser);

        if (scenario.withPublicationReminder) {
          expect(schedulesBefore.map((schedule) => schedule.type)).toContain(
            ScheduleType.ReminderResearcherPublications,
          );
        }
        expect(await readSchedules(id)).toEqual(schedulesBefore);

        const after = await readDocument(id);
        expect(after).not.toHaveProperty('statusBeforeFinish');
        expect(comparable(after)).toEqual(comparable(before));

        const newEntries = after.history.slice(before.history.length).map((entry) => entry.type);
        expect(newEntries).toEqual([HistoryEventType.ProposalFinished, scenario.returnEntry]);
        locationDecisionEntries.forEach((type) => expect(after.history.map((entry) => entry.type)).not.toContain(type));

        expect(mockEventEngineService.handleProposalStatusChange).toHaveBeenCalledTimes(scenario.statusEmails);
      });
    });

    describe('a project finished before the origin was stored', () => {
      const legacyFixture = () => {
        const fixture = { ...deliveryFixture(), status: ProposalStatus.FinishedProject };
        delete (fixture as { statusBeforeFinish?: ProposalStatus }).statusBeforeFinish;
        return fixture;
      };

      it.each([ProposalStatus.Contracting, ProposalStatus.ExpectDataDelivery])(
        'cannot be declined to %s',
        async (target) => {
          const id = await insert(legacyFixture());
          const before = await readDocument(id);

          await expect(proposalMiscService.setStatus(id, target, fdpgUser)).rejects.toThrow();
          expect(await readDocument(id)).toEqual(before);
        },
      );

      it('is declined to DATA_RESEARCH', async () => {
        const id = await insert(legacyFixture());

        await proposalMiscService.setStatus(id, ProposalStatus.DataResearch, fdpgUser);

        expect((await readDocument(id)).status).toBe(ProposalStatus.DataResearch);
        expect(mockEventEngineService.handleProposalStatusChange).toHaveBeenCalledTimes(1);
      });
    });

    describe('the website record of a linked registration', () => {
      it('follows the finish and the decline', async () => {
        const registrationId = await insert({
          projectAbbreviation: 'FINISH-REGISTRATION',
          type: ProposalType.RegisteringForm,
          status: ProposalStatus.Published,
          ownerId: 'owner-1',
          version: { mayor: 1, minor: 0 },
          registerInfo: {
            isInternalRegistration: true,
            originalProposalStatus: ProposalStatus.Contracting,
            syncStatus: SyncStatus.Synced,
          },
        });
        const id = await insert({ ...contractingFixture(), registerFormId: registrationId });
        const websiteRecord = async () => {
          const { registerInfo } = await readDocument(registrationId);
          return [registerInfo.originalProposalStatus, registerInfo.syncStatus];
        };

        await proposalMiscService.setStatus(id, ProposalStatus.FinishedProject, fdpgUser);
        expect(await websiteRecord()).toEqual([ProposalStatus.FinishedProject, SyncStatus.OutOfSync]);

        await proposalMiscService.setStatus(id, ProposalStatus.Contracting, fdpgUser);
        expect(await websiteRecord()).toEqual([ProposalStatus.Contracting, SyncStatus.OutOfSync]);
      });
    });

    describe('the site lists', () => {
      const idsFound = async (filter: object) =>
        (await proposalModel.find(filter).lean().exec()).map((document) => document._id.toString()).sort();

      // The DIZ and UAC finished filters as they were before projects could be finished in CONTRACTING.
      const previousFinishedFilter = (miiLocation: string) => ({
        $or: [
          { requestedButExcludedLocations: miiLocation },
          { status: ProposalStatus.ReadyToArchive, signedContracts: miiLocation },
          { status: ProposalStatus.Rejected, uacApprovedLocations: miiLocation },
          { status: ProposalStatus.Rejected, signedContracts: miiLocation },
        ],
      });

      it('show a project finished in CONTRACTING as finished to the site that had not signed', async () => {
        const id = await insert(contractingFixture());

        await proposalMiscService.setStatus(id, ProposalStatus.FinishedProject, fdpgUser);

        expect(await idsFound(getFilterForDiz(PanelQuery.DizFinished, siteUser(Role.DizMember, 'UKF')))).toEqual([id]);
        expect(await idsFound(getFilterForUac(PanelQuery.UacFinished, siteUser(Role.UacMember, 'UKF')))).toEqual([id]);
        expect(await idsFound(getFilterForDiz(PanelQuery.DizOngoing, siteUser(Role.DizMember, 'UKT')))).toEqual([id]);
        expect(await idsFound(getFilterForDiz(PanelQuery.DizFinished, siteUser(Role.DizMember, 'UKT')))).toEqual([]);
      });

      it('do not change for a project finished after CONTRACTING', async () => {
        const id = await insert(contractingFixture());

        await proposalMiscService.setStatus(id, ProposalStatus.ExpectDataDelivery, fdpgUser);
        await proposalMiscService.setStatus(id, ProposalStatus.FinishedProject, fdpgUser);

        expect((await readDocument(id)).uacApprovedLocations).toEqual([]);
        for (const miiLocation of ['UKT', 'UKF']) {
          const previous = await idsFound(previousFinishedFilter(miiLocation));
          expect(
            await idsFound(getFilterForDiz(PanelQuery.DizFinished, siteUser(Role.DizMember, miiLocation))),
          ).toEqual(previous);
          expect(
            await idsFound(getFilterForUac(PanelQuery.UacFinished, siteUser(Role.UacMember, miiLocation))),
          ).toEqual(previous);
        }
      });
    });
  },
);
