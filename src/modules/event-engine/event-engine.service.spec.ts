import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { TestingModule, Test } from '@nestjs/testing';
import { Model } from 'mongoose';
import { ProposalDocument, Proposal } from '../proposal/schema/proposal.schema';
import { EventEngineService } from './event-engine.service';
import { CommentAnswerEventService } from './events/comments/comment-answer-event.service';
import { CommentEventService } from './events/comments/comment-event.service';
import { ContractingService } from './events/contracting/contracting.service';
import { LocationVoteService } from './events/location-vote/location-vote.service';
import { ProposalLockService } from './events/proposal-lock/proposal-lock.service';
import { PublicationNotificationService } from './events/publications/publication-notification.service';
import { ReportNotificationService } from './events/reports/report-notification.service';
import { StatusChangeService } from './events/status-change/status-change.service';
import { StatusReminderService } from './events/status-reminder/status-reminder.service';
import { DeadlineEventService } from './events/deadlines/deadline-event.service';
import { ParticipantEmailSummaryService } from './events/summary/participant-email-summary.service';
import { DataDeliveryEventService } from './events/data-delivery/data-delivery-event.service';
import { Location } from '../location/schema/location.schema';
import { ProposalStatus } from '../proposal/enums/proposal-status.enum';
import { ProposalType } from '../proposal/enums/proposal-type.enum';
import { ScheduleType } from '../scheduler/enums/schedule-type.enum';

describe('EventEngineService', () => {
  let eventEngineService: EventEngineService;
  let proposalModel: Model<ProposalDocument>;
  let statusChangeService: StatusChangeService;
  let proposalLockService: ProposalLockService;
  let statusReminderService: StatusReminderService;
  let commentEventService: CommentEventService;
  let commentAnswerEventService: CommentAnswerEventService;
  let locationVoteService: LocationVoteService;
  let contractingService: ContractingService;
  let reportNotificationService: ReportNotificationService;
  let publicationNotificationService: PublicationNotificationService;
  let configService: ConfigService;
  let dataDeliveryEventService: DataDeliveryEventService;
  let deadlineEventService: DeadlineEventService;
  let participantEmailSummaryService: ParticipantEmailSummaryService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EventEngineService,
        {
          provide: getModelToken(Proposal.name),
          useValue: {
            findById: jest.fn(),
          },
        },
        {
          provide: StatusChangeService,
          useValue: {
            handleStatusChange: jest.fn(),
          },
        },
        {
          provide: ProposalLockService,
          useValue: {
            handleProposalLockChange: jest.fn(),
          },
        },
        {
          provide: StatusReminderService,
          useValue: {
            handleStatusReminder: jest.fn(),
          },
        },
        {
          provide: CommentEventService,
          useValue: {
            handleCommentCreation: jest.fn(),
            handleTaskCompletion: jest.fn(),
          },
        },
        {
          provide: CommentAnswerEventService,
          useValue: {
            handleCommentAnswerCreation: jest.fn(),
          },
        },
        {
          provide: LocationVoteService,
          useValue: {
            handleDizApproval: jest.fn(),
            handleUacApproval: jest.fn(),
            sendCompletedMailIfNecessary: jest.fn(),
          },
        },
        {
          provide: ContractingService,
          useValue: {
            handleContractSign: jest.fn(),
            handleLocationSign: jest.fn(),
          },
        },
        {
          provide: ReportNotificationService,
          useValue: {
            handleReportCreate: jest.fn(),
          },
        },
        {
          provide: PublicationNotificationService,
          useValue: {
            handlePublicationCreate: jest.fn(),
            handlePublicationUpdate: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn().mockImplementation((key: string) => key),
          },
        },
        {
          provide: DeadlineEventService,
          useValue: {
            sendForDeadlineChange: jest.fn(),
          },
        },
        {
          provide: ParticipantEmailSummaryService,
          useValue: {
            handleParticipatingScientistSummary: jest.fn(),
          },
        },
        {
          provide: DataDeliveryEventService,
          useValue: {
            handleDataDeliveryInitiated: jest.fn(),
            handleDataDeliveryDataReady: jest.fn(),
            handleDataDeliveryDataReturn: jest.fn(),
          },
        },
      ],
    }).compile();

    eventEngineService = module.get<EventEngineService>(EventEngineService);
    proposalModel = module.get<Model<ProposalDocument>>(getModelToken(Proposal.name));
    statusChangeService = module.get<StatusChangeService>(StatusChangeService);
    proposalLockService = module.get<ProposalLockService>(ProposalLockService);
    statusReminderService = module.get<StatusReminderService>(StatusReminderService);
    commentEventService = module.get<CommentEventService>(CommentEventService);
    commentAnswerEventService = module.get<CommentAnswerEventService>(CommentAnswerEventService);
    locationVoteService = module.get<LocationVoteService>(LocationVoteService);
    contractingService = module.get<ContractingService>(ContractingService);
    reportNotificationService = module.get<ReportNotificationService>(ReportNotificationService);
    publicationNotificationService = module.get<PublicationNotificationService>(PublicationNotificationService);
    configService = module.get<ConfigService>(ConfigService);
    dataDeliveryEventService = module.get<DataDeliveryEventService>(DataDeliveryEventService);
    deadlineEventService = module.get<DeadlineEventService>(DeadlineEventService);
    participantEmailSummaryService = module.get<ParticipantEmailSummaryService>(ParticipantEmailSummaryService);
  });

  const proposal = {
    _id: 'proposalId',
    status: 'status',
    statusChangeDate: new Date(),
  };

  const locations = [{ _id: 'loc1' } as Location, { _id: 'loc2' } as Location];

  const expectedUrl = `PORTAL_HOST/proposals/${proposal._id}/details`;

  it('should handleProposalStatusChange', async () => {
    await eventEngineService.handleProposalStatusChange(proposal as any);
    expect(statusChangeService.handleStatusChange).toHaveBeenCalledWith(proposal, expectedUrl);
  });

  it('should handleProposalLockChange', async () => {
    await eventEngineService.handleProposalLockChange(proposal as any);
    expect(proposalLockService.handleProposalLockChange).toHaveBeenCalledWith(proposal, expectedUrl);
  });

  it('should handleProposalStatusSchedule', async () => {
    const saveMock = jest.fn();
    jest.spyOn(proposalModel, 'findById').mockResolvedValueOnce({
      ...proposal,
      save: saveMock,
      scheduledEvents: [
        {
          scheduleId: 'scheduleId',
        },
        {
          scheduleId: 'scheduleId2',
        },
      ],
    });

    const event = {
      referenceDocumentId: 'proposalId',
      _id: {
        toString: () => 'scheduleId',
      },
    } as any;

    await eventEngineService.handleProposalStatusSchedule(event);

    expect(statusReminderService.handleStatusReminder).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'proposalId' }),
      expectedUrl,
      event,
    );
  });

  it('should handleProposalDizApproval', async () => {
    const vote = true;
    const location = 'UKL';
    await eventEngineService.handleProposalDizApproval(proposal as any, vote, location);
    expect(locationVoteService.handleDizApproval).toHaveBeenCalledWith(proposal, vote, location, expectedUrl);
  });

  it('should handleProposalSecondDizApproval', async () => {
    const vote = true;
    const location = 'UKL';
    await eventEngineService.handleProposalSecondDizApproval(proposal as any, vote, location);
    expect(locationVoteService.sendCompletedMailIfNecessary).toHaveBeenCalledWith(
      proposal,
      vote,
      location,
      expectedUrl,
    );
  });

  it('should handleProposalUacApproval', async () => {
    const vote = true;
    const location = 'UKL';
    await eventEngineService.handleProposalUacApproval(proposal as any, vote, location);
    expect(locationVoteService.handleUacApproval).toHaveBeenCalledWith(proposal, vote, location, expectedUrl);
  });

  it('should handleProposalContractSign', async () => {
    const vote = true;
    const user = { name: 'Test' } as any;
    await eventEngineService.handleProposalContractSign(proposal as any, vote, user);
    expect(contractingService.handleContractSign).toHaveBeenCalledWith(proposal, vote, user, expectedUrl);
  });

  it('should handleProposalCommentCreation', async () => {
    const user = { name: 'Test' } as any;
    const comment = { content: 'comment' } as any;
    await eventEngineService.handleProposalCommentCreation(proposal as any, comment, user);
    expect(commentEventService.handleCommentCreation).toHaveBeenCalledWith(proposal, comment, user, expectedUrl);
  });

  it('should handleProposalCommentAnswerCreation', async () => {
    const user = { name: 'Test' } as any;
    const comment = { content: 'comment' } as any;
    const answer = { content: 'answer' } as any;
    await eventEngineService.handleProposalCommentAnswerCreation(proposal as any, comment, answer, user);
    expect(commentAnswerEventService.handleCommentAnswerCreation).toHaveBeenCalledWith(
      proposal,
      comment,
      answer,
      user,
      expectedUrl,
    );
  });

  it('should handleProposalTaskCompletion', async () => {
    const user = { name: 'Test' } as any;
    const comment = { content: 'comment' } as any;
    await eventEngineService.handleProposalTaskCompletion(proposal as any, comment, user);
    expect(commentEventService.handleTaskCompletion).toHaveBeenCalledWith(proposal, comment, user, expectedUrl);
  });

  it('should handleProposalReportCreate', async () => {
    const report = { content: 'report' } as any;
    await eventEngineService.handleProposalReportCreate(proposal as any, report);
    expect(reportNotificationService.handleReportCreate).toHaveBeenCalledWith(proposal, report, expectedUrl);
  });

  it('should handleProposalPublicationCreate', async () => {
    const publication = { content: 'publication' } as any;
    await eventEngineService.handleProposalPublicationCreate(proposal as any, publication);
    expect(publicationNotificationService.handlePublicationCreate).toHaveBeenCalledWith(
      proposal,
      publication,
      expectedUrl,
    );
  });

  it('should handleProposalPublicationUpdate', async () => {
    const publicationId = 'pub-123';
    const publication = { content: 'publication' } as any;
    await eventEngineService.handleProposalPublicationUpdate(proposal as any, publicationId, publication);
    expect(publicationNotificationService.handlePublicationUpdate).toHaveBeenCalledWith(
      proposal,
      publication,
      expectedUrl,
    );
  });

  it('should call handleDataDeliveryInitiated with the correct arguments', async () => {
    await eventEngineService.handleDataDeliveryInitiated(proposal as any, locations);

    expect(dataDeliveryEventService.handleDataDeliveryInitiated).toHaveBeenCalledWith(proposal, expectedUrl, locations);
  });

  it('should call handleDataDeliveryDataReady with the correct arguments', async () => {
    await eventEngineService.handleDataDeliveryDataReady(proposal as any, locations);

    expect(dataDeliveryEventService.handleDataDeliveryDataReady).toHaveBeenCalledWith(proposal, expectedUrl, locations);
  });

  it('should call handleDataDeliveryDataReturn with the correct arguments', async () => {
    await eventEngineService.handleDataDeliveryDataReturn(proposal as any);

    expect(dataDeliveryEventService.handleDataDeliveryDataReturn).toHaveBeenCalledWith(proposal, expectedUrl);
  });

  it('should handleProposalContractingSkip', async () => {
    await eventEngineService.handleProposalContractingSkip(proposal as any);
    expect(contractingService.handleLocationSign).toHaveBeenCalledWith(proposal, expectedUrl);
  });

  it('should handleDeadlineChange', async () => {
    const changeList = {
      FEASIBILITY_PANEL_REVIEW: new Date('2024-01-01'),
      UAC_REVIEW: null,
    } as any;
    await eventEngineService.handleDeadlineChange(proposal as any, changeList);
    expect(deadlineEventService.sendForDeadlineChange).toHaveBeenCalledWith(proposal, changeList, expectedUrl);
  });

  it('should handleParticipatingResearcherSummarySchedule', async () => {
    const saveMock = jest.fn();
    const dueAfter = new Date('2024-01-15T10:00:00Z');
    jest.spyOn(proposalModel, 'findById').mockResolvedValueOnce({
      ...proposal,
      save: saveMock,
      scheduledEvents: [
        {
          scheduleId: 'scheduleId',
        },
        {
          scheduleId: 'scheduleId2',
        },
      ],
    });

    const event = {
      referenceDocumentId: 'proposalId',
      dueAfter: dueAfter,
      _id: {
        toString: () => 'scheduleId',
      },
    } as any;

    await eventEngineService.handleParticipatingResearcherSummarySchedule(event);

    const expectedFromDate = new Date(dueAfter);
    expectedFromDate.setDate(expectedFromDate.getDate() - 1);
    expectedFromDate.setHours(0, 0, 0, 0);

    expect(participantEmailSummaryService.handleParticipatingScientistSummary).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'proposalId' }),
      expectedUrl,
      expectedFromDate,
    );
    expect(saveMock).toHaveBeenCalled();
  });

  describe('copied registrations', () => {
    const suppressionPrefix = 'No e-mail for copied registration';

    type Fixture = {
      _id: string;
      status: ProposalStatus;
      type: ProposalType;
      registerInfo?: { isInternalRegistration: boolean; originalProposalId?: string };
    };

    const copiedRegistration: Fixture = {
      _id: 'copiedRegistrationId',
      status: ProposalStatus.FdpgCheck,
      type: ProposalType.RegisteringForm,
      registerInfo: { isInternalRegistration: true, originalProposalId: 'proposalId' },
    };
    const formRegistration: Fixture = {
      _id: 'formRegistrationId',
      status: ProposalStatus.FdpgCheck,
      type: ProposalType.RegisteringForm,
      registerInfo: { isInternalRegistration: false },
    };
    const applicationForm: Fixture = {
      _id: 'applicationFormId',
      status: ProposalStatus.FdpgCheck,
      type: ProposalType.ApplicationForm,
    };

    const vote = true;
    const location = 'UKL';
    const user = { name: 'Test' } as any;
    const comment = { content: 'comment' } as any;
    const answer = { content: 'answer' } as any;
    const report = { content: 'report' } as any;
    const publication = { content: 'publication' } as any;
    const changeList = { DUE_DAYS_LOCATION_CHECK: new Date('2024-01-01') } as any;
    const statusScheduleEvent = {
      type: ScheduleType.ReminderFdpgCheck,
      referenceDocumentId: 'referenceDocumentId',
      _id: { toString: () => 'scheduleId' },
    } as any;
    const summaryScheduleEvent = {
      type: ScheduleType.ParticipatingResearcherSummary,
      referenceDocumentId: 'referenceDocumentId',
      dueAfter: new Date('2024-01-15T10:00:00Z'),
      _id: { toString: () => 'scheduleId' },
    } as any;
    const expectedFromDate = new Date(summaryScheduleEvent.dueAfter);
    expectedFromDate.setDate(expectedFromDate.getDate() - 1);
    expectedFromDate.setHours(0, 0, 0, 0);

    const urlOf = (fixture: Fixture) => `PORTAL_HOST/proposals/${fixture._id}/details`;

    const loadFromDatabase = (fixture: Fixture) => {
      const document = {
        ...fixture,
        save: jest.fn(),
        scheduledEvents: [{ scheduleId: 'scheduleId' }, { scheduleId: 'scheduleId2' }],
      };
      jest.spyOn(proposalModel, 'findById').mockResolvedValueOnce(document as any);
      return document;
    };

    type GuardCase = {
      method: string;
      event?: (fixture: Fixture) => string;
      call: (fixture: Fixture) => Promise<void>;
      delegate: () => unknown;
      expectedArgs: (fixture: Fixture) => unknown[];
    };

    // One row per public engine method. The completeness test below fails when a
    // new handler is added without a row here, and so without the guard.
    const guardCases: GuardCase[] = [
      {
        method: 'handleProposalStatusChange',
        event: (fixture) => `handleProposalStatusChange:${fixture.status}`,
        call: (fixture) => eventEngineService.handleProposalStatusChange(fixture as any),
        delegate: () => statusChangeService.handleStatusChange,
        expectedArgs: (fixture) => [fixture, urlOf(fixture)],
      },
      {
        method: 'handleProposalLockChange',
        call: (fixture) => eventEngineService.handleProposalLockChange(fixture as any),
        delegate: () => proposalLockService.handleProposalLockChange,
        expectedArgs: (fixture) => [fixture, urlOf(fixture)],
      },
      {
        method: 'handleProposalStatusSchedule',
        event: () => `handleProposalStatusSchedule:${ScheduleType.ReminderFdpgCheck}`,
        call: (fixture) => {
          loadFromDatabase(fixture);
          return eventEngineService.handleProposalStatusSchedule(statusScheduleEvent);
        },
        delegate: () => statusReminderService.handleStatusReminder,
        expectedArgs: (fixture) => [expect.objectContaining({ _id: fixture._id }), urlOf(fixture), statusScheduleEvent],
      },
      {
        method: 'handleProposalDizApproval',
        call: (fixture) => eventEngineService.handleProposalDizApproval(fixture as any, vote, location),
        delegate: () => locationVoteService.handleDizApproval,
        expectedArgs: (fixture) => [fixture, vote, location, urlOf(fixture)],
      },
      {
        method: 'handleProposalSecondDizApproval',
        call: (fixture) => eventEngineService.handleProposalSecondDizApproval(fixture as any, vote, location),
        delegate: () => locationVoteService.sendCompletedMailIfNecessary,
        expectedArgs: (fixture) => [fixture, vote, location, urlOf(fixture)],
      },
      {
        method: 'handleProposalUacApproval',
        call: (fixture) => eventEngineService.handleProposalUacApproval(fixture as any, vote, location),
        delegate: () => locationVoteService.handleUacApproval,
        expectedArgs: (fixture) => [fixture, vote, location, urlOf(fixture)],
      },
      {
        method: 'handleProposalContractSign',
        call: (fixture) => eventEngineService.handleProposalContractSign(fixture as any, vote, user),
        delegate: () => contractingService.handleContractSign,
        expectedArgs: (fixture) => [fixture, vote, user, urlOf(fixture)],
      },
      {
        method: 'handleProposalContractingSkip',
        call: (fixture) => eventEngineService.handleProposalContractingSkip(fixture as any),
        delegate: () => contractingService.handleLocationSign,
        expectedArgs: (fixture) => [fixture, urlOf(fixture)],
      },
      {
        method: 'handleProposalCommentCreation',
        call: (fixture) => eventEngineService.handleProposalCommentCreation(fixture as any, comment, user),
        delegate: () => commentEventService.handleCommentCreation,
        expectedArgs: (fixture) => [fixture, comment, user, urlOf(fixture)],
      },
      {
        method: 'handleProposalCommentAnswerCreation',
        call: (fixture) =>
          eventEngineService.handleProposalCommentAnswerCreation(fixture as any, comment, answer, user),
        delegate: () => commentAnswerEventService.handleCommentAnswerCreation,
        expectedArgs: (fixture) => [fixture, comment, answer, user, urlOf(fixture)],
      },
      {
        method: 'handleProposalTaskCompletion',
        call: (fixture) => eventEngineService.handleProposalTaskCompletion(fixture as any, comment, user),
        delegate: () => commentEventService.handleTaskCompletion,
        expectedArgs: (fixture) => [fixture, comment, user, urlOf(fixture)],
      },
      {
        method: 'handleProposalReportCreate',
        call: (fixture) => eventEngineService.handleProposalReportCreate(fixture as any, report),
        delegate: () => reportNotificationService.handleReportCreate,
        expectedArgs: (fixture) => [fixture, report, urlOf(fixture)],
      },
      {
        method: 'handleProposalPublicationCreate',
        call: (fixture) => eventEngineService.handleProposalPublicationCreate(fixture as any, publication),
        delegate: () => publicationNotificationService.handlePublicationCreate,
        expectedArgs: (fixture) => [fixture, publication, urlOf(fixture)],
      },
      {
        method: 'handleProposalPublicationUpdate',
        call: (fixture) => eventEngineService.handleProposalPublicationUpdate(fixture as any, 'pub-123', publication),
        delegate: () => publicationNotificationService.handlePublicationUpdate,
        expectedArgs: (fixture) => [fixture, publication, urlOf(fixture)],
      },
      {
        method: 'handleDeadlineChange',
        call: (fixture) => eventEngineService.handleDeadlineChange(fixture as any, changeList),
        delegate: () => deadlineEventService.sendForDeadlineChange,
        expectedArgs: (fixture) => [fixture, changeList, urlOf(fixture)],
      },
      {
        method: 'handleDataDeliveryInitiated',
        call: (fixture) => eventEngineService.handleDataDeliveryInitiated(fixture as any, locations),
        delegate: () => dataDeliveryEventService.handleDataDeliveryInitiated,
        expectedArgs: (fixture) => [fixture, urlOf(fixture), locations],
      },
      {
        method: 'handleDataDeliveryDataReady',
        call: (fixture) => eventEngineService.handleDataDeliveryDataReady(fixture as any, locations),
        delegate: () => dataDeliveryEventService.handleDataDeliveryDataReady,
        expectedArgs: (fixture) => [fixture, urlOf(fixture), locations],
      },
      {
        method: 'handleDataDeliveryDataReturn',
        call: (fixture) => eventEngineService.handleDataDeliveryDataReturn(fixture as any),
        delegate: () => dataDeliveryEventService.handleDataDeliveryDataReturn,
        expectedArgs: (fixture) => [fixture, urlOf(fixture)],
      },
      {
        method: 'handleParticipatingResearcherSummarySchedule',
        event: () => `handleParticipatingResearcherSummarySchedule:${ScheduleType.ParticipatingResearcherSummary}`,
        call: (fixture) => {
          loadFromDatabase(fixture);
          return eventEngineService.handleParticipatingResearcherSummarySchedule(summaryScheduleEvent);
        },
        delegate: () => participantEmailSummaryService.handleParticipatingScientistSummary,
        expectedArgs: (fixture) => [expect.objectContaining({ _id: fixture._id }), urlOf(fixture), expectedFromDate],
      },
    ];

    let logSpy: jest.SpyInstance;

    beforeEach(() => {
      logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    });

    afterEach(() => {
      logSpy.mockRestore();
    });

    const suppressionLines = () =>
      logSpy.mock.calls
        .map(([message]) => message)
        .filter((message) => typeof message === 'string' && message.startsWith(suppressionPrefix));

    it.each(guardCases)(
      '$method sends nothing for a copied registration and logs it once',
      async ({ method, event, call, delegate }) => {
        await call(copiedRegistration);

        expect(delegate()).not.toHaveBeenCalled();
        const eventName = event ? event(copiedRegistration) : method;
        expect(logSpy).toHaveBeenCalledTimes(1);
        expect(logSpy).toHaveBeenCalledWith(`${suppressionPrefix} ${copiedRegistration._id}: ${eventName}`);
      },
    );

    describe.each([
      ['a form registration', formRegistration],
      ['a proposal', applicationForm],
    ])('for %s', (_label, fixture) => {
      it.each(guardCases)('$method delegates as today', async ({ call, delegate, expectedArgs }) => {
        await call(fixture);

        expect(delegate()).toHaveBeenCalledTimes(1);
        expect(delegate()).toHaveBeenCalledWith(...expectedArgs(fixture));
        expect(suppressionLines()).toEqual([]);
      });
    });

    it.each([
      {
        method: 'handleProposalStatusSchedule',
        call: () => eventEngineService.handleProposalStatusSchedule(statusScheduleEvent),
        delegate: () => statusReminderService.handleStatusReminder,
      },
      {
        method: 'handleParticipatingResearcherSummarySchedule',
        call: () => eventEngineService.handleParticipatingResearcherSummarySchedule(summaryScheduleEvent),
        delegate: () => participantEmailSummaryService.handleParticipatingScientistSummary,
      },
    ])('$method still removes the processed event from a copied registration', async ({ call, delegate }) => {
      const document = loadFromDatabase(copiedRegistration);

      await call();

      expect(delegate()).not.toHaveBeenCalled();
      expect(document.scheduledEvents).toEqual([{ scheduleId: 'scheduleId2' }]);
      expect(document.save).toHaveBeenCalledTimes(1);
    });

    it.each([
      {
        method: 'handleProposalStatusChange',
        call: () => eventEngineService.handleProposalStatusChange(null),
        delegate: () => statusChangeService.handleStatusChange,
      },
      {
        method: 'handleProposalLockChange',
        call: () => eventEngineService.handleProposalLockChange(null),
        delegate: () => proposalLockService.handleProposalLockChange,
      },
    ])('$method does nothing for a missing proposal', async ({ call, delegate }) => {
      await expect(call()).resolves.toBeUndefined();

      expect(delegate()).not.toHaveBeenCalled();
      expect(suppressionLines()).toEqual([]);
    });

    it('has a guard case for every public handler', () => {
      const handlers = Object.getOwnPropertyNames(EventEngineService.prototype)
        .filter((name) => name.startsWith('handle'))
        .sort();

      expect(handlers).toEqual(guardCases.map(({ method }) => method).sort());
    });
  });
});
