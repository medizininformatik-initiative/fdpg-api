import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Role } from 'src/shared/enums/role.enum';
import { CommentType } from '../comment/enums/comment-type.enum';
import { EmailService } from '../email/email.service';
import { HistoryEventType } from '../proposal/enums/history-event.enum';
import { ProposalStatus } from '../proposal/enums/proposal-status.enum';
import { ProposalType } from '../proposal/enums/proposal-type.enum';
import { Proposal } from '../proposal/schema/proposal.schema';
import { ScheduleType } from '../scheduler/enums/schedule-type.enum';
import { KeycloakUtilService } from '../user/keycloak-util.service';
import { EventEngineService } from './event-engine.service';
import { CommentAnswerEventService } from './events/comments/comment-answer-event.service';
import { CommentEventService } from './events/comments/comment-event.service';
import { ContractingService } from './events/contracting/contracting.service';
import { DataDeliveryEventService } from './events/data-delivery/data-delivery-event.service';
import { DeadlineEventService } from './events/deadlines/deadline-event.service';
import { LocationVoteService } from './events/location-vote/location-vote.service';
import { ProposalLockService } from './events/proposal-lock/proposal-lock.service';
import { PublicationNotificationService } from './events/publications/publication-notification.service';
import { ReportNotificationService } from './events/reports/report-notification.service';
import { StatusChangeService } from './events/status-change/status-change.service';
import { StatusReminderService } from './events/status-reminder/status-reminder.service';
import { ParticipantEmailSummaryService } from './events/summary/participant-email-summary.service';

// Runs the real topic services behind the engine and checks what reaches
// EmailService.send: nothing for a copied registration, today's messages otherwise.
describe('EventEngineService e-mail suppression', () => {
  const OWNER = 'owner@test.de';
  const FDPG = 'fdpg@test.de';
  const DIZ = 'diz@test.de';
  const UAC = 'uac@test.de';
  const PARTICIPANT = 'participant@test.de';
  const RESPONSIBLE = 'responsible@test.de';

  const baseProposal = {
    projectAbbreviation: 'ABBR',
    status: ProposalStatus.FdpgCheck,
    owner: { id: 'ownerId', role: Role.Researcher },
    participants: [{ researcher: { email: PARTICIPANT, firstName: 'Pat', lastName: 'Participant' } }],
    projectResponsible: { researcher: { email: RESPONSIBLE, firstName: 'Rae', lastName: 'Responsible' } },
    openDizChecks: ['UKL'],
    dizApprovedLocations: ['UKL'],
    uacApprovedLocations: ['UKL'],
    signedContracts: ['UKL'],
    openDizConditionChecks: [],
    requestedButExcludedLocations: [],
    numberOfRequestedLocations: 1,
    deadlines: { DUE_DAYS_LOCATION_CHECK: new Date('2026-12-31T00:00:00Z') },
    isLocked: true,
    isContractingComplete: true,
    contractingSkipped: false,
    history: [{ type: HistoryEventType.ProposalFdpgCheck, createdAt: new Date() }],
  };

  const copiedRegistration = {
    ...baseProposal,
    _id: 'copiedRegistrationId',
    type: ProposalType.RegisteringForm,
    registerInfo: { isInternalRegistration: true, originalProposalId: 'originalProposalId' },
  };
  const formRegistration = {
    ...baseProposal,
    _id: 'formRegistrationId',
    type: ProposalType.RegisteringForm,
    registerInfo: { isInternalRegistration: false },
  };
  const applicationForm = {
    ...baseProposal,
    _id: 'applicationFormId',
    type: ProposalType.ApplicationForm,
  };

  type Fixture = typeof applicationForm | typeof formRegistration | typeof copiedRegistration;

  const fdpgUser = { userId: 'fdpgId', roles: [Role.FdpgMember], singleKnownRole: Role.FdpgMember } as any;
  const researcherUser = {
    userId: 'ownerId',
    roles: [Role.Researcher],
    singleKnownRole: Role.Researcher,
    isFromLocation: false,
  } as any;

  const messageToOwner = {
    type: CommentType.ProposalMessageToOwner,
    content: 'message',
    createdAt: new Date(),
    owner: { role: Role.FdpgMember },
  } as any;
  const messageFromOwner = { ...messageToOwner, owner: { role: Role.Researcher } } as any;
  const answerFromFdpg = { content: 'answer', createdAt: new Date(), owner: { role: Role.FdpgMember } } as any;
  const answerFromOwner = { ...answerFromFdpg, owner: { role: Role.Researcher } } as any;
  const taskForOwner = {
    type: CommentType.ProposalTask,
    content: 'task',
    createdAt: new Date(),
    owner: { role: Role.FdpgMember },
  } as any;

  const locations = [{ _id: 'UKL' }] as any;

  const scheduleEvent = (type: ScheduleType) =>
    ({
      type,
      referenceDocumentId: 'referenceDocumentId',
      dueAfter: new Date(),
      _id: { toString: () => 'scheduleId' },
    }) as any;

  let eventEngineService: EventEngineService;
  let emailService: { send: jest.Mock };
  let storedProposal: Fixture;

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EventEngineService,
        StatusChangeService,
        StatusReminderService,
        CommentEventService,
        CommentAnswerEventService,
        LocationVoteService,
        ContractingService,
        ProposalLockService,
        ReportNotificationService,
        PublicationNotificationService,
        DeadlineEventService,
        ParticipantEmailSummaryService,
        DataDeliveryEventService,
        {
          provide: getModelToken(Proposal.name),
          useValue: {
            findById: jest.fn().mockImplementation(async () => ({
              ...storedProposal,
              save: jest.fn(),
              scheduledEvents: [{ scheduleId: 'scheduleId' }],
            })),
          },
        },
        {
          provide: EmailService,
          useValue: { send: jest.fn().mockResolvedValue(undefined) },
        },
        {
          provide: KeycloakUtilService,
          useValue: {
            getValidContactsByUserIds: jest.fn().mockResolvedValue([OWNER]),
            getFdpgMemberLevelContacts: jest.fn().mockResolvedValue([{ email: FDPG, id: 'fdpg1' }]),
            getDizMembers: jest
              .fn()
              .mockResolvedValue([{ email: DIZ, id: 'diz1', miiLocation: 'UKL', singleKnownRole: Role.DizMember }]),
            getUacMembers: jest
              .fn()
              .mockResolvedValue([{ email: UAC, id: 'uac1', miiLocation: 'UKL', singleKnownRole: Role.UacMember }]),
            getLocationContacts: jest
              .fn()
              .mockImplementation((_locations: string[], members: { email: string }[]) =>
                members.map((member) => member.email),
              ),
          },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockImplementation((key: string) => key) },
        },
      ],
    }).compile();

    eventEngineService = module.get<EventEngineService>(EventEngineService);
    emailService = module.get(EmailService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  type MailCase = {
    name: string;
    run: (proposal: Fixture) => Promise<void>;
    // The `to` list of every message the unchanged code sends for a form registration or a proposal.
    expected: string[][];
  };

  const statusChange = (status: ProposalStatus, expected: string[][]): MailCase => ({
    name: `handleProposalStatusChange ${status}`,
    run: (proposal) => eventEngineService.handleProposalStatusChange({ ...proposal, status } as any),
    expected,
  });

  const statusSchedule = (type: ScheduleType, expected: string[][]): MailCase => ({
    name: `handleProposalStatusSchedule ${type}`,
    run: (proposal) => {
      storedProposal = proposal;
      return eventEngineService.handleProposalStatusSchedule(scheduleEvent(type));
    },
    expected,
  });

  const mailCases: MailCase[] = [
    statusChange(ProposalStatus.FdpgCheck, [[OWNER], [FDPG]]),
    statusChange(ProposalStatus.Rework, [[OWNER]]),
    statusChange(ProposalStatus.Rejected, [[OWNER], [FDPG]]),
    statusChange(ProposalStatus.Archived, [[OWNER], [FDPG]]),
    statusChange(ProposalStatus.LocationCheck, [[OWNER], [FDPG], [DIZ]]),
    statusChange(ProposalStatus.DataResearch, [[OWNER], [FDPG], [DIZ]]),
    statusSchedule(ScheduleType.ReminderFdpgCheck, [[FDPG]]),
    statusSchedule(ScheduleType.ReminderLocationCheck1, [[DIZ], [UAC]]),
    statusSchedule(ScheduleType.ReminderLocationCheck2, [[DIZ], [UAC]]),
    statusSchedule(ScheduleType.ReminderLocationCheck3, [[DIZ], [UAC]]),
    statusSchedule(ScheduleType.ReminderResearcherPublications, [[OWNER]]),
    statusSchedule(ScheduleType.ReminderFinishedProject1, [[FDPG]]),
    statusSchedule(ScheduleType.ReminderFinishedProject2, [[FDPG]]),
    {
      name: 'handleParticipatingResearcherSummarySchedule',
      run: (proposal) => {
        storedProposal = proposal;
        return eventEngineService.handleParticipatingResearcherSummarySchedule(
          scheduleEvent(ScheduleType.ParticipatingResearcherSummary),
        );
      },
      expected: [[PARTICIPANT, RESPONSIBLE]],
    },
    {
      name: 'handleProposalLockChange',
      run: (proposal) => eventEngineService.handleProposalLockChange(proposal as any),
      expected: [[OWNER]],
    },
    {
      name: 'handleProposalDizApproval',
      run: (proposal) => eventEngineService.handleProposalDizApproval(proposal as any, true, 'UKL'),
      expected: [[UAC], [FDPG]],
    },
    {
      name: 'handleProposalSecondDizApproval',
      run: (proposal) => eventEngineService.handleProposalSecondDizApproval(proposal as any, true, 'UKL'),
      expected: [[FDPG]],
    },
    {
      name: 'handleProposalUacApproval',
      run: (proposal) => eventEngineService.handleProposalUacApproval(proposal as any, true, 'UKL'),
      expected: [[DIZ], [FDPG]],
    },
    {
      name: 'handleProposalContractSign',
      run: (proposal) => eventEngineService.handleProposalContractSign(proposal as any, true, researcherUser),
      expected: [[DIZ], [FDPG]],
    },
    {
      name: 'handleProposalContractingSkip',
      run: (proposal) => eventEngineService.handleProposalContractingSkip(proposal as any),
      expected: [[FDPG]],
    },
    {
      name: 'handleProposalCommentCreation message from FDPG to the owner',
      run: (proposal) => eventEngineService.handleProposalCommentCreation(proposal as any, messageToOwner, fdpgUser),
      expected: [[OWNER]],
    },
    {
      name: 'handleProposalCommentCreation message from the owner to FDPG',
      run: (proposal) =>
        eventEngineService.handleProposalCommentCreation(proposal as any, messageFromOwner, researcherUser),
      expected: [[FDPG]],
    },
    {
      name: 'handleProposalCommentAnswerCreation answer from FDPG to the owner',
      run: (proposal) =>
        eventEngineService.handleProposalCommentAnswerCreation(
          proposal as any,
          messageToOwner,
          answerFromFdpg,
          fdpgUser,
        ),
      expected: [[OWNER]],
    },
    {
      name: 'handleProposalCommentAnswerCreation answer from the owner to FDPG',
      run: (proposal) =>
        eventEngineService.handleProposalCommentAnswerCreation(
          proposal as any,
          messageToOwner,
          answerFromOwner,
          researcherUser,
        ),
      expected: [[FDPG]],
    },
    {
      name: 'handleProposalTaskCompletion task completed by the owner',
      run: (proposal) => eventEngineService.handleProposalTaskCompletion(proposal as any, taskForOwner, researcherUser),
      expected: [[FDPG]],
    },
    {
      name: 'handleProposalReportCreate',
      run: (proposal) => eventEngineService.handleProposalReportCreate(proposal as any, { title: 'report' } as any),
      expected: [[FDPG]],
    },
    {
      name: 'handleProposalPublicationCreate',
      run: (proposal) =>
        eventEngineService.handleProposalPublicationCreate(proposal as any, { title: 'publication' } as any),
      expected: [[FDPG]],
    },
    {
      name: 'handleProposalPublicationUpdate',
      run: (proposal) =>
        eventEngineService.handleProposalPublicationUpdate(proposal as any, 'publicationId', {
          title: 'publication',
        } as any),
      expected: [[FDPG]],
    },
    {
      name: 'handleDeadlineChange',
      run: (proposal) =>
        eventEngineService.handleDeadlineChange(
          proposal as any,
          {
            DUE_DAYS_LOCATION_CHECK: new Date('2026-12-31T00:00:00Z'),
          } as any,
        ),
      expected: [[FDPG], [DIZ], [UAC], [OWNER]],
    },
    {
      name: 'handleDataDeliveryInitiated',
      run: (proposal) => eventEngineService.handleDataDeliveryInitiated(proposal as any, locations),
      expected: [[OWNER], [FDPG], [DIZ]],
    },
    {
      name: 'handleDataDeliveryDataReady',
      run: (proposal) => eventEngineService.handleDataDeliveryDataReady(proposal as any, locations),
      expected: [[OWNER], [FDPG], [DIZ]],
    },
    {
      name: 'handleDataDeliveryDataReturn',
      run: (proposal) => eventEngineService.handleDataDeliveryDataReturn(proposal as any),
      expected: [[OWNER], [FDPG]],
    },
  ];

  const recipientsOfSentMails = () =>
    emailService.send.mock.calls.map(([mail]) => (mail.to as string[]).join(',')).sort();

  describe('for a copied registration', () => {
    it.each(mailCases)('$name sends no e-mail', async ({ run }) => {
      await run(copiedRegistration);

      expect(emailService.send).not.toHaveBeenCalled();
    });
  });

  describe.each([
    ['a form registration', formRegistration],
    ['a proposal', applicationForm],
  ])('for %s', (_label, fixture) => {
    it.each(mailCases)('$name sends the same e-mails as today', async ({ run, expected }) => {
      await run(fixture);

      expect(recipientsOfSentMails()).toEqual(expected.map((to) => to.join(',')).sort());
    });
  });
});
