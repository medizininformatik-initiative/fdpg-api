import { Test, TestingModule } from '@nestjs/testing';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { ProposalTypeOfUse } from '../../enums/proposal-type-of-use.enum';
import { ProposalDocument } from '../../schema/proposal.schema';
import { ProposalPdfService } from '../proposal-pdf.service';
import { FormDefinitionService } from 'src/modules/form-definition/form-definition.service';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { StorageService } from 'src/modules/storage/storage.service';
import { PdfEngineService } from 'src/modules/pdf-engine/pdf-engine.service';
import { SchedulerRegistry } from '@nestjs/schedule';
import { FeasibilityService } from 'src/modules/feasibility/feasibility.service';
import { AdminConfigService } from 'src/modules/admin/admin-config.service';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { getBlobName } from '../../utils/proposal.utils';
import { UseCaseUpload } from '../../enums/upload-type.enum';
import { SupportedMimetype } from '../../enums/supported-mime-type.enum';
import { ParticipantType } from '../../enums/participant-type.enum';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { getModelToken } from '@nestjs/mongoose';
import { Proposal } from '../../schema/proposal.schema';
import { addUpload } from '../../utils/proposal.utils';

jest.mock('class-transformer', () => {
  const original = jest.requireActual('class-transformer');
  return {
    ...original,
    plainToClass: jest.fn().mockImplementation((cls, plain, options) => plain),
  };
});

jest.mock('../../utils/proposal-history.util', () => ({
  addHistoryItemForStatus: jest.fn(),
  addHistoryItemForProposalLock: jest.fn(),
  addHistoryItemForChangedDeadline: jest.fn(),
}));

jest.mock('../../utils/proposal.utils', () => ({
  ...jest.requireActual('../../utils/proposal.utils'),
  getBlobName: jest.fn().mockReturnValue('blobName'),
  addUpload: jest.fn(),
}));

describe('ProposalPdfService', () => {
  let proposalPdfService: ProposalPdfService;

  let storageService: jest.Mocked<StorageService>;
  let pdfEngineService: jest.Mocked<PdfEngineService>;
  let schedulerRegistry: jest.Mocked<SchedulerRegistry>;
  let feasibilityService: jest.Mocked<FeasibilityService>;
  let adminConfigService: jest.Mocked<AdminConfigService>;
  const proposalModel = { updateOne: jest.fn() };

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
      assignedDataSources: [PlatformIdentifier.Mii],
    },
  } as FdpgRequest;

  const proposalId = 'proposalId';
  const projectAbbreviation = 'projectAbbreviation';
  const researcher = {
    _id: 'userId',
    email: 'info@appsfactory.de',
  };
  const participant = { researcher, participantCategory: ParticipantType.ProjectLeader };

  const proposalContent = {
    _id: proposalId,
    projectAbbreviation,
    status: ProposalStatus.FdpgCheck,
    selectedDataSources: [PlatformIdentifier.Mii],
    participants: [participant],
    userProject: {
      typeOfUse: {
        usage: [ProposalTypeOfUse.Biosample],
        difeUsage: [ProposalTypeOfUse.Distributed],
      },
      feasibility: {
        id: undefined,
      },
      cohorts: {
        selectedCohorts: [
          {
            feasibilityQueryId: 1,
            label: 'label',
            isManualUpload: false,
          },
          {
            feasibilityQueryId: 2,
            label: 'label',
            isManualUpload: true,
          },
        ],
      },
    },
  };

  const getProposalDocument = () => {
    const proposalDocument = {
      ...proposalContent,
      save: jest.fn().mockImplementation(function () {
        return JSON.parse(JSON.stringify(this));
      }),
      set: jest.fn(),
    };
    return proposalDocument as any as ProposalDocument;
  };

  const privacyTextMock = {
    messages: {
      [ProposalTypeOfUse.Biosample]: {
        headline: 'headline',
        text: 'text',
      },
    },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProposalPdfService,
        { provide: getModelToken(Proposal.name), useValue: proposalModel },
        {
          provide: StorageService,
          useValue: {
            uploadFile: jest.fn(),
          },
        },
        {
          provide: PdfEngineService,
          useValue: {
            createProposalPdf: jest.fn().mockResolvedValue('buffer' as any as Buffer),
          },
        },
        {
          provide: SchedulerRegistry,
          useValue: {
            addTimeout: jest.fn(),
          },
        },
        {
          provide: FeasibilityService,
          useValue: {
            getQueryContentById: jest.fn().mockResolvedValue({ content: 'content' }),
          },
        },
        {
          provide: AdminConfigService,
          useValue: {
            getDataPrivacyConfig: jest.fn().mockResolvedValue(privacyTextMock),
          },
        },
        { provide: FormDefinitionService, useValue: { getReleasedVersion: jest.fn() } },
        {
          provide: DataSourceConfigService,
          useValue: { findByKey: jest.fn(), findForResearchers: jest.fn().mockResolvedValue(null) },
        },
      ],
      imports: [],
    }).compile();

    proposalPdfService = module.get<ProposalPdfService>(ProposalPdfService) as jest.Mocked<ProposalPdfService>;
    storageService = module.get<StorageService>(StorageService) as jest.Mocked<StorageService>;
    pdfEngineService = module.get<PdfEngineService>(PdfEngineService) as jest.Mocked<PdfEngineService>;
    schedulerRegistry = module.get<SchedulerRegistry>(SchedulerRegistry) as jest.Mocked<SchedulerRegistry>;
    feasibilityService = module.get<FeasibilityService>(FeasibilityService) as jest.Mocked<FeasibilityService>;
  });

  it('should be defined', () => {
    expect(proposalPdfService).toBeDefined();
  });

  describe('getPdfProposalFile', () => {
    it('should call api to generate pdf and return buffer', async () => {
      const proposal = getProposalDocument();
      const proposalDocument = {
        ...proposal,
        userProject: {
          ...proposal.userProject,
          feasibility: {
            id: undefined,
          },
        },
        toObject: function () {
          return JSON.parse(JSON.stringify(this));
        },
      } as any as ProposalDocument;

      await proposalPdfService.getPdfProposalFile(proposalDocument, request.user);
      jest.advanceTimersByTime(600);

      const expectedDataPrivacy = [{ headline: 'headline', text: 'text' }];
      expect(pdfEngineService.createProposalPdf).toHaveBeenCalled();
      expect(pdfEngineService.createProposalPdf).toHaveBeenCalledWith(
        expect.objectContaining({ projectAbbreviation: proposalDocument.projectAbbreviation }),
        expectedDataPrivacy,
        proposalDocument.selectedDataSources,
      );
      expect(pdfEngineService.createProposalPdf).not.toBeUndefined();
    });
  });

  describe('createProposalPdf', () => {
    const runScheduledTasks = async () => {
      const timeouts = schedulerRegistry.addTimeout.mock.calls.length;
      jest.advanceTimersByTime(600);
      // The task awaits several promises; let them settle.
      for (let i = 0; i < 20; i++) {
        await Promise.resolve();
      }
      return timeouts;
    };

    it('pushes the PDF in one atomic write and never saves the stale document (TC-32)', async () => {
      const proposal = {
        ...getProposalDocument(),
        _id: 'proposalId',
        selectedDataSources: [PlatformIdentifier.Mii],
        toObject: () => ({}),
      } as any as ProposalDocument;

      await proposalPdfService.createProposalPdf(proposal, request.user);
      expect(await runScheduledTasks()).toBe(1);

      expect(storageService.uploadFile).toHaveBeenCalledWith(
        'blobName',
        expect.objectContaining({ mimetype: SupportedMimetype.Pdf }),
        request.user,
      );
      expect(proposalModel.updateOne).toHaveBeenCalledTimes(1);
      expect(proposalModel.updateOne).toHaveBeenCalledWith(
        { _id: 'proposalId' },
        {
          $push: {
            uploads: expect.objectContaining({ blobName: 'blobName', type: UseCaseUpload.ProposalPDF }),
          },
          $set: { updatedAt: expect.any(Date) },
        },
      );
      expect(proposal.save).not.toHaveBeenCalled();
      expect(addUpload).not.toHaveBeenCalled();
    });

    it('writes one upload per data source, each atomically', async () => {
      const proposal = {
        ...getProposalDocument(),
        _id: 'proposalId',
        selectedDataSources: [PlatformIdentifier.Mii, PlatformIdentifier.LegacyDife],
        toObject: () => ({}),
      } as any as ProposalDocument;

      await proposalPdfService.createProposalPdf(proposal, request.user);
      expect(await runScheduledTasks()).toBe(2);

      expect(proposalModel.updateOne).toHaveBeenCalledTimes(2);
      expect(proposal.save).not.toHaveBeenCalled();
    });

    it.each([
      ['the PDF service', () => pdfEngineService.createProposalPdf.mockRejectedValueOnce(new Error('unreachable'))],
      ['the storage', () => storageService.uploadFile.mockRejectedValueOnce(new Error('unreachable'))],
    ])('logs a failure of %s inside the timer and stores no upload, without throwing', async (_where, fail) => {
      fail();
      const logError = jest.spyOn((proposalPdfService as any).logger, 'error').mockImplementation(() => undefined);
      const proposal = {
        ...getProposalDocument(),
        _id: 'proposalId',
        selectedDataSources: [PlatformIdentifier.Mii],
        toObject: () => ({}),
      } as any as ProposalDocument;

      await proposalPdfService.createProposalPdf(proposal, request.user);
      expect(await runScheduledTasks()).toBe(1);

      expect(logError).toHaveBeenCalledWith(
        'Could not create the PDF of proposal proposalId for MII',
        expect.stringContaining('unreachable'),
      );
      expect(proposalModel.updateOne).not.toHaveBeenCalled();
    });

    it('lets the timer callback itself resolve when the task fails', async () => {
      pdfEngineService.createProposalPdf.mockRejectedValueOnce(new Error('unreachable'));
      jest.spyOn((proposalPdfService as any).logger, 'error').mockImplementation(() => undefined);
      const setTimeoutSpy = jest.spyOn(global, 'setTimeout');
      const proposal = {
        ...getProposalDocument(),
        _id: 'proposalId',
        selectedDataSources: [PlatformIdentifier.Mii],
        toObject: () => ({}),
      } as any as ProposalDocument;

      await proposalPdfService.createProposalPdf(proposal, request.user);
      const callback = setTimeoutSpy.mock.calls.at(-1)[0] as () => Promise<void>;
      await expect(callback()).resolves.toBeUndefined();
      setTimeoutSpy.mockRestore();
    });
  });

  describe('the configured part in the PDF (review finding B4)', () => {
    const released = {
      basicFields: [{ key: 'projectAbbreviation', enabled: false, required: false }],
      elements: [{ fieldId: 'q1', page: 4, order: 0, type: 'SHORT_TEXT', label: { en: 'Cohort' } }],
      variables: { freeTextRequired: true },
      state: 'RELEASED',
      version: 2,
    };

    it('sends each part with its names, method, released form version and marked file name', async () => {
      const formDefinitionService = (proposalPdfService as any).formDefinitionService;
      const dataSourceConfigService = (proposalPdfService as any).dataSourceConfigService;
      formDefinitionService.getReleasedVersion.mockResolvedValue(released);
      dataSourceConfigService.findByKey.mockResolvedValue({
        key: 'GEMTEX',
        shortName: 'GeMTeX',
        name: { en: 'GeMTeX cohort' },
        variableMethod: 'A',
      });
      const proposal = {
        ...getProposalDocument(),
        selectedDataSources: [],
        configuredDataSources: [
          { key: 'GEMTEX', formVersion: 2, answers: { q1: 'x' }, variableFile: { fileName: 'marked.csv' } },
        ],
        toObject: () => ({}),
      } as any as ProposalDocument;

      await proposalPdfService.createPdfBuffer(proposal, [], []);

      expect(formDefinitionService.getReleasedVersion).toHaveBeenCalledWith('GEMTEX', 2);
      const [sent] = pdfEngineService.createProposalPdf.mock.calls[0];
      expect((sent as any).printConfiguredParts).toEqual([
        {
          key: 'GEMTEX',
          formVersion: 2,
          shortName: 'GeMTeX',
          name: { en: 'GeMTeX cohort' },
          variableMethod: 'A',
          form: { basicFields: released.basicFields, elements: released.elements, variables: released.variables },
          variableFileName: 'marked.csv',
        },
      ]);
    });

    const readNothingElse = () => {
      (proposalPdfService as any).formDefinitionService.getReleasedVersion.mockResolvedValue(undefined);
      (proposalPdfService as any).dataSourceConfigService.findByKey.mockResolvedValue(null);
    };

    it('sends the chosen data holders by name, and "All data holders" when none is chosen (FDPG-26)', async () => {
      readNothingElse();
      const dataSourceConfigService = (proposalPdfService as any).dataSourceConfigService;
      dataSourceConfigService.findForResearchers.mockResolvedValue({
        key: 'GEMTEX',
        dataHolders: [
          { _id: 'h1', name: { en: 'Leipzig' } },
          { _id: 'h2', name: { en: 'Munich' } },
        ],
      });

      const [chosen, all] = await proposalPdfService.printConfiguredParts([
        { key: 'GEMTEX', formVersion: 2, dataHolderIds: ['h2', 'gone'] } as any,
        { key: 'GEMTEX', formVersion: 2 } as any,
      ]);

      expect(chosen.dataHolderChoice).toEqual({ all: false, names: [{ en: 'Munich' }, { de: 'gone', en: 'gone' }] });
      expect(all.dataHolderChoice).toEqual({ all: true, names: [] });
    });

    it('sends no data-holder line for a data source with one data holder', async () => {
      readNothingElse();
      (proposalPdfService as any).dataSourceConfigService.findForResearchers.mockResolvedValue({
        key: 'GEMTEX',
        dataHolders: [{ _id: 'h1', name: { en: 'Leipzig' } }],
      });

      const [part] = await proposalPdfService.printConfiguredParts([{ key: 'GEMTEX', formVersion: 2 } as any]);

      expect(part.dataHolderChoice).toBeUndefined();
    });

    it('still makes the PDF when the form or the record cannot be read, without them', async () => {
      (proposalPdfService as any).formDefinitionService.getReleasedVersion.mockRejectedValue(new Error('gone'));
      (proposalPdfService as any).dataSourceConfigService.findByKey.mockRejectedValue(new Error('gone'));

      expect(await proposalPdfService.printConfiguredParts([{ key: 'GEMTEX', formVersion: 2 } as any])).toEqual([
        {
          key: 'GEMTEX',
          formVersion: 2,
          shortName: undefined,
          name: undefined,
          variableMethod: undefined,
          form: undefined,
          variableFileName: undefined,
        },
      ]);
    });

    it('sends nothing extra for an MII application', async () => {
      const proposal = {
        ...getProposalDocument(),
        selectedDataSources: [PlatformIdentifier.Mii],
        configuredDataSources: undefined,
        toObject: () => ({}),
      } as any as ProposalDocument;

      await proposalPdfService.createPdfBuffer(proposal, [], [PlatformIdentifier.Mii]);

      const [sent] = pdfEngineService.createProposalPdf.mock.calls[0];
      expect('printConfiguredParts' in (sent as any)).toBe(false);
      expect((proposalPdfService as any).formDefinitionService.getReleasedVersion).not.toHaveBeenCalled();
    });
  });

  describe('createPrivacyTextForUsage', () => {
    it('should drop entries with no configured text instead of leaving holes', async () => {
      // privacyTextMock has no text configured for the DIFE 'all' key used below,
      // and toEqual/toHaveBeenCalledWith silently ignore undefined array items,
      // so this test asserts on length to actually catch a regression.
      const proposal = getProposalDocument();

      const result = await proposalPdfService.createPrivacyTextForUsage(proposal as any);

      expect(result).toHaveLength(1);
      expect(result).toEqual([{ headline: 'headline', text: 'text' }]);
    });
  });

  describe('getFeasibilityJson', () => {
    it('should set status for LocationCheck and create the proposal Pdf', async () => {
      const feasibilityId = 'feasibilityId';
      const proposal = getProposalDocument();
      const proposalDocument = {
        ...proposal,
        userProject: {
          ...proposal.userProject,
          feasibility: {
            id: feasibilityId,
          },
        },
        toObject: function () {
          return JSON.parse(JSON.stringify(this));
        },
      } as any as ProposalDocument;

      await proposalPdfService.fetchAndGenerateFeasibilityPdf(proposalDocument, request.user);

      expect(getBlobName).toHaveBeenCalledWith(proposalId, UseCaseUpload.FeasibilityQuery);

      const expectedFile = expect.objectContaining({
        originalname: 'Machbarkeits-Anfrage.json',
        mimetype: SupportedMimetype.Json,
      });
      expect(storageService.uploadFile).toHaveBeenCalledWith('blobName', expectedFile, request.user);
    });
  });
});
