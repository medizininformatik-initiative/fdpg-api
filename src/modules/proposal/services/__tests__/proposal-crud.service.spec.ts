import { ConflictException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { GuideService } from 'src/modules/guide/guide.service';
import { FormDefinitionService } from 'src/modules/form-definition/form-definition.service';
import { VariablesSettingsService } from 'src/modules/form-definition/variables-settings.service';
import { Test, TestingModule } from '@nestjs/testing';
import { Error as MongooseError, Model } from 'mongoose';
import { EventEngineService } from 'src/modules/event-engine/event-engine.service';
import { Role } from 'src/shared/enums/role.enum';
import { SharedService } from 'src/shared/shared.service';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { ProposalCreateDto, ProposalGetDto, ProposalUpdateDto } from '../../dto/proposal/proposal.dto';
import { Proposal, ProposalDocument } from '../../schema/proposal.schema';
import { ProposalCrudService } from '../proposal-crud.service';
import { StatusChangeService } from '../status-change.service';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { addHistoryItemForStatus } from '../../utils/proposal-history.util';
import { validateProposalAccess } from '../../utils/validate-access.util';
import { NoErrorThrownError, getError } from 'test/get-error';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToClass } from 'class-transformer';
import { ProposalValidation } from '../../enums/porposal-validation.enum';
import { SortOrderDto } from 'src/shared/dto/sort-order.dto';
import { PanelQuery } from '../../enums/panel-query.enum';
import { FilterQuery } from 'mongoose';
import { OrderDirection } from 'src/shared/constants/global.constants';
import { GetListProjection } from '../../schema/constants/get-list.projection';
import { validateMatchingId } from 'src/shared/utils/validate-matching-ids.util';
import { validateStatusChange } from '../../utils/validate-status-change.util';
import { CheckUniqueProposalDto } from '../../dto/check-unique-proposal.dto';
import { ProposalFormService } from 'src/modules/proposal-form/proposal-form.service';
import { ProposalSyncService } from '../proposal-sync.service';
import { LocationService } from 'src/modules/location/service/location.service';
import { ProposalType } from '../../enums/proposal-type.enum';
import { mergeProposal } from '../../utils/merge-proposal.util';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { ResearcherDictionaryService } from 'src/modules/data-dictionary/service/researcher-dictionary.service';

class ProposalModel {
  constructor(data) {
    if (data) {
      Object.assign(this, data);
    }
  }
  save = jest.fn().mockImplementation(() => {
    return {
      ...JSON.parse(JSON.stringify(this)),
      toObject: jest.fn().mockImplementation(() => JSON.parse(JSON.stringify(this))),
    };
  });
  static find = jest.fn();
  static findById = jest.fn();
  static findOne = jest.fn();
  static findOneAndUpdate = jest.fn();
  static deleteOne = jest.fn();
  static exists = jest.fn();
}

jest.mock('class-transformer', () => {
  const original = jest.requireActual('class-transformer');
  return {
    ...original,
    plainToClass: jest.fn().mockImplementation((cls, plain, options) => plain),
  };
});

jest.mock('../../utils/proposal-history.util', () => ({
  addHistoryItemForStatus: jest.fn(),
}));

jest.mock('src/shared/utils/get-owner.util', () => ({
  getOwner: jest.fn().mockImplementation((user) => 'user'),
}));

jest.mock('../../utils/validate-access.util', () => ({
  validateProposalAccess: jest.fn().mockImplementation(() => true),
}));

const userGroups = ['group'];
jest.mock('src/shared/utils/user-group.utils', () => ({
  convertUserToGroups: jest.fn().mockImplementation(() => userGroups),
}));

const filterQueryResult = { status: ProposalStatus.Draft } as FilterQuery<Proposal>;
jest.mock('../../utils/proposal-filter/proposal-filter.util', () => ({
  getProposalFilter: jest.fn().mockImplementation(() => filterQueryResult),
}));

jest.mock('src/shared/utils/validate-matching-ids.util', () => ({
  validateMatchingId: jest.fn(),
}));

jest.mock('../../utils/validate-status-change.util', () => ({
  validateStatusChange: jest.fn(),
}));

jest.mock('../../utils/merge-proposal.util', () => ({
  mergeProposal: jest.fn(),
}));

describe('ProposalCrudService', () => {
  let proposalCrudService: ProposalCrudService;
  let model: Model<ProposalDocument>;

  let eventEngineService: jest.Mocked<EventEngineService>;
  let sharedService: jest.Mocked<SharedService>;
  let statusChangeService: jest.Mocked<StatusChangeService>;
  let proposalFormService: jest.Mocked<ProposalFormService>;
  let proposalSyncService: jest.Mocked<ProposalSyncService>;
  let locationService: jest.Mocked<LocationService>;
  let researcherDictionaryService: jest.Mocked<ResearcherDictionaryService>;
  let variablesSettingsService: jest.Mocked<VariablesSettingsService>;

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
      isFromLocation: false,
      isKnownLocation: false,
    },
  } as FdpgRequest;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProposalCrudService,
        {
          provide: getModelToken(Proposal.name),
          useValue: ProposalModel,
        },
        {
          provide: EventEngineService,
          useValue: {
            handleProposalStatusChange: jest.fn(),
          },
        },
        {
          provide: SharedService,
          useValue: {
            deleteProposalWithDependencies: jest.fn(),
          },
        },
        {
          provide: StatusChangeService,
          useValue: {
            handleEffects: jest.fn(),
            updateLinkedRegistration: jest.fn(),
          },
        },
        {
          provide: ProposalFormService,
          useValue: {
            getCurrentVersion: jest.fn(),
          },
        },
        {
          provide: ProposalSyncService,
          useValue: {
            syncProposal: jest.fn(),
            retrySync: jest.fn(),
            syncAllProposals: jest.fn(),
          },
        },
        {
          provide: LocationService,
          useValue: {
            findById: jest.fn().mockImplementation(() => undefined),
          },
        },
        {
          provide: DataSourceConfigService,
          useValue: {
            findOfferedFormVersion: jest.fn(),
            findByKey: jest.fn().mockResolvedValue(null),
          },
        },
        {
          provide: GuideService,
          useValue: {
            confirmFinalCheck: jest.fn(),
          },
        },
        {
          provide: FormDefinitionService,
          useValue: {
            checkConfiguredAnswers: jest.fn(),
            // FDPG-6: the hand-in reads the statements of the part's form version.
            getReleasedVersion: jest.fn().mockResolvedValue({ dataSourceKey: 'GEMTEX', version: 1, statements: [] }),
          },
        },
        {
          provide: VariablesSettingsService,
          useValue: {
            checkText: jest.fn(async (part) => part.variableText?.trim() || undefined),
          },
        },
        {
          provide: ResearcherDictionaryService,
          useValue: {
            checkSelections: jest.fn(async (_key, selections) => selections),
          },
        },
      ],
      imports: [],
    }).compile();

    model = module.get<Model<ProposalDocument>>(getModelToken(Proposal.name));

    proposalCrudService = module.get<ProposalCrudService>(ProposalCrudService);
    eventEngineService = module.get<EventEngineService>(EventEngineService) as jest.Mocked<EventEngineService>;
    sharedService = module.get<SharedService>(SharedService) as jest.Mocked<SharedService>;
    statusChangeService = module.get<StatusChangeService>(StatusChangeService) as jest.Mocked<StatusChangeService>;
    proposalFormService = module.get<ProposalFormService>(ProposalFormService) as jest.Mocked<ProposalFormService>;
    proposalSyncService = module.get<ProposalSyncService>(ProposalSyncService) as jest.Mocked<ProposalSyncService>;
    locationService = module.get<LocationService>(LocationService) as jest.Mocked<LocationService>;
    researcherDictionaryService = module.get(ResearcherDictionaryService) as jest.Mocked<ResearcherDictionaryService>;
    variablesSettingsService = module.get(VariablesSettingsService) as jest.Mocked<VariablesSettingsService>;
  });

  it('should be defined', () => {
    expect(proposalCrudService).toBeDefined();
  });

  describe('create', () => {
    it('should create a proposal', async () => {
      const proposal = {
        projectAbbreviation: 'test',
        status: ProposalStatus.Draft,
      } as any;

      const createDto = proposal as ProposalCreateDto;

      const result = await proposalCrudService.create(createDto, request.user);

      expect(addHistoryItemForStatus).toHaveBeenCalledWith(
        expect.objectContaining({ projectAbbreviation: proposal.projectAbbreviation }),
        request.user,
      );

      expect(statusChangeService.handleEffects).toHaveBeenCalledWith(
        expect.objectContaining({ projectAbbreviation: proposal.projectAbbreviation }),
        null,
        request.user,
      );

      expect(result.version).toEqual({ mayor: 0, minor: 0 });
      expect(result.status).toEqual(proposal.status);
      expect(result.ownerName).toEqual(request.user.fullName);
      expect(result.owner).toEqual('user');
      expect(result.projectAbbreviation).toEqual(proposal.projectAbbreviation);
    });

    it('should handle status change effects if not draft', async () => {
      const proposal = {
        projectAbbreviation: 'test',
        status: ProposalStatus.FdpgCheck,
      } as any;

      const createDto = proposal as ProposalCreateDto;

      const result = await proposalCrudService.create(createDto, request.user);

      expect(eventEngineService.handleProposalStatusChange).toHaveBeenCalledWith(
        expect.objectContaining({ projectAbbreviation: proposal.projectAbbreviation }),
      );

      expect(result.status).toEqual(proposal.status);
    });

    it('should store false for isInternalRegistration whatever the request sends', async () => {
      const registerInfo = { isInternalRegistration: true, originalProposalId: 'originalId', projectUrl: 'url' };
      const createDto = {
        projectAbbreviation: 'test',
        status: ProposalStatus.Draft,
        type: ProposalType.RegisteringForm,
        registerInfo: { ...registerInfo },
      } as any as ProposalCreateDto;

      const result = await proposalCrudService.create(createDto, request.user);

      expect(result.registerInfo).toEqual({ projectUrl: 'url', isInternalRegistration: false });
    });

    it('should not link a new proposal to an original project, also for a duplicated copy', async () => {
      const createDto = {
        projectAbbreviation: 'test-Copy(1)',
        status: ProposalStatus.Draft,
        type: ProposalType.RegisteringForm,
        registerInfo: {
          isInternalRegistration: true,
          originalProposalId: 'originalId',
          originalProposalStatus: ProposalStatus.FinishedProject,
          projectUrl: 'url',
        },
      } as any as ProposalCreateDto;

      const result = await proposalCrudService.create(createDto, request.user);

      expect(result.registerInfo.isInternalRegistration).toBe(false);
      expect(result.registerInfo.originalProposalId).toBeUndefined();
      expect(result.registerInfo.originalProposalStatus).toBeUndefined();
      expect(result.registerInfo.projectUrl).toBe('url');
    });

    it('should not create registerInfo for a proposal without it', async () => {
      const createDto = { projectAbbreviation: 'test', status: ProposalStatus.Draft } as any as ProposalCreateDto;

      const result = await proposalCrudService.create(createDto, request.user);

      expect(result.registerInfo).toBeUndefined();
    });
  });

  describe('findDocument', () => {
    it('should find a proposal without projection', async () => {
      const proposalId = 'proposalId';
      const desiredProjection = undefined;
      const expectedProjection = { ['reports.content']: 0 };
      const willBeModified = false;

      const proposal = { _id: proposalId } as any as ProposalDocument;
      ProposalModel.findById.mockResolvedValueOnce(proposal);

      const result = await proposalCrudService.findDocument(
        proposalId,
        request.user,
        desiredProjection,
        willBeModified,
      );
      expect(result).toEqual(proposal);
      expect(ProposalModel.findById).toHaveBeenCalledWith(proposalId, expectedProjection);
      expect(validateProposalAccess).toHaveBeenCalledWith(proposal, request.user, undefined, willBeModified, undefined);
    });

    it('should find a proposal with projection', async () => {
      const proposalId = 'proposalId';
      const expectedProjection = {
        ['reports.content']: 1,
        owner: 1,
        projectResponsible: 1,
        participants: 1,
        deadlines: 1,
        selectedDataSources: 1,
        dataDelivery: 1,
        type: 1,
      };
      const desiredProjection = { ['reports.content']: 1 };
      const willBeModified = true;

      const proposal = { _id: proposalId, owner: { name: 'Lars' } } as any as ProposalDocument;
      const proposalWithOwner = { ...proposal, owner: { name: 'Lars' } } as any as ProposalDocument;
      ProposalModel.findById.mockResolvedValueOnce(proposalWithOwner);

      const result = await proposalCrudService.findDocument(
        proposalId,
        request.user,
        desiredProjection,
        willBeModified,
      );
      expect(result).toEqual(proposal);
      expect(ProposalModel.findById).toHaveBeenCalledWith(proposalId, expectedProjection);
      expect(validateProposalAccess).toHaveBeenCalledWith(proposal, request.user, undefined, willBeModified, undefined);
    });

    it('should find a proposal with diz member projection', async () => {
      const proposalId = 'proposalId';
      const user = { ...request.user, singleKnownRole: Role.DizMember };
      const expectedProjection = {
        ['reports.content']: 1,
        owner: 1,
        projectResponsible: 1,
        additionalLocationInformation: 1,
        conditionalApprovals: 1,
        contractAcceptedByResearcher: 1,
        contractRejectedByResearcher: 1,
        locationConditionDraft: 1,
        openDizChecks: 1,
        dizApprovedLocations: 1,
        uacApprovedLocations: 1,
        openDizConditionChecks: 1,
        signedContracts: 1,
        requestedButExcludedLocations: 1,
        type: 1,
      };
      const desiredProjection = { ['reports.content']: 1 };
      const willBeModified = true;

      const proposal = { _id: proposalId, owner: { name: 'Lars' } } as any as ProposalDocument;
      const proposalWithOwner = { ...proposal, owner: { name: 'Lars' } } as any as ProposalDocument;
      ProposalModel.findById.mockResolvedValueOnce(proposalWithOwner);

      const result = await proposalCrudService.findDocument(proposalId, user, desiredProjection, willBeModified);
      expect(result).toEqual(proposal);
      expect(ProposalModel.findById).toHaveBeenCalledWith(proposalId, expectedProjection);
      expect(validateProposalAccess).toHaveBeenCalledWith(proposal, user, undefined, willBeModified, undefined);
    });

    it('should find a proposal with uac member projection', async () => {
      const proposalId = 'proposalId';
      const user = { ...request.user, singleKnownRole: Role.UacMember };
      const expectedProjection = {
        ['reports.content']: 1,
        owner: 1,
        projectResponsible: 1,
        additionalLocationInformation: 1,
        conditionalApprovals: 1,
        contractAcceptedByResearcher: 1,
        contractRejectedByResearcher: 1,
        dizApprovedLocations: 1,
        locationConditionDraft: 1,
        openDizConditionChecks: 1,
        uacApprovedLocations: 1,
        signedContracts: 1,
        requestedButExcludedLocations: 1,
        openDizChecks: 1,
        type: 1,
      };
      const desiredProjection = { ['reports.content']: 1 };
      const willBeModified = true;

      const proposal = { _id: proposalId, owner: { name: 'Lars' } } as any as ProposalDocument;
      const proposalWithOwner = { ...proposal, owner: { name: 'Lars' } } as any as ProposalDocument;
      ProposalModel.findById.mockResolvedValueOnce(proposalWithOwner);

      const result = await proposalCrudService.findDocument(proposalId, user, desiredProjection, willBeModified);
      expect(result).toEqual(proposal);
      expect(ProposalModel.findById).toHaveBeenCalledWith(proposalId, expectedProjection);
      expect(validateProposalAccess).toHaveBeenCalledWith(proposal, user, undefined, willBeModified, undefined);
    });

    it('should throw 404 if not found', async () => {
      const proposalId = 'proposalId';
      const desiredProjection = undefined;
      const willBeModified = false;

      ProposalModel.findById.mockResolvedValueOnce(undefined);

      const serviceCall = proposalCrudService.findDocument(proposalId, request.user, desiredProjection, willBeModified);

      const error = await getError(async () => await serviceCall);

      expect(error).toBeDefined();
      expect(error).not.toBeInstanceOf(NoErrorThrownError);
      expect(error).toBeInstanceOf(NotFoundException);
    });
  });

  describe('find', () => {
    it('should find a proposal', async () => {
      const proposalId = 'proposalId';
      const proposalContent = { _id: proposalId } as any;
      const proposal = { ...proposalContent, toObject: () => proposalContent } as any as ProposalDocument;
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposal);

      const result = await proposalCrudService.find(proposalId, request.user);

      const plainToClassConfig = {
        strategy: 'excludeAll',
        groups: [...userGroups, ProposalValidation.IsOutput, request.user.singleKnownRole],
        selectedDataSources: [],
      };
      expect(plainToClass).toHaveBeenCalledWith(ProposalGetDto, proposalContent, plainToClassConfig);

      expect(result).toEqual(proposalContent);
    });
  });

  describe('findAll', () => {
    it('should find all proposals', async () => {
      const sortOrder = {
        order: OrderDirection.ASC,
        sortBy: 'projectAbbreviation',
      } as SortOrderDto;

      const panelQuery = PanelQuery.Draft;

      const proposalId = 'proposalId';
      const proposal = {
        _id: proposalId,
        ownerName: 'ownerName',
        userProject: { generalProjectInformation: { projectTitle: 'Title' } },
      } as any as ProposalDocument;
      ProposalModel.find.mockResolvedValueOnce([proposal]);

      const result = await proposalCrudService.findAll(sortOrder, panelQuery, request.user);

      expect(ProposalModel.find).toHaveBeenCalledWith(filterQueryResult, null, {
        sort: { [sortOrder.sortBy]: sortOrder.order },
        projection: GetListProjection,
      });
    });
  });

  describe('update', () => {
    test.each([ProposalStatus.Draft, ProposalStatus.FdpgCheck])(
      'should update a proposal with same status or different status',
      async (proposalStatus: ProposalStatus.Draft | ProposalStatus.FdpgCheck) => {
        const proposalId = 'proposalId';
        const proposalUpdate = { _id: proposalId, status: proposalStatus } as any as ProposalUpdateDto;

        const saveResult = {
          toObject: jest.fn().mockReturnValue(proposalUpdate),
        };
        const toBeUpdated = {
          _id: proposalId,
          status: ProposalStatus.Draft,
          save: jest.fn().mockReturnValue(saveResult),
        } as any as ProposalDocument;
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(toBeUpdated);

        const result = await proposalCrudService.update(proposalId, proposalUpdate, request.user);

        expect(validateMatchingId).toHaveBeenCalledWith(proposalId, proposalUpdate._id);

        expect(statusChangeService.handleEffects).toHaveBeenCalledWith(
          expect.objectContaining(toBeUpdated),
          toBeUpdated.status,
          request.user,
        );

        expect(result).toEqual(proposalUpdate);

        if (proposalStatus === ProposalStatus.Draft) {
          expect(validateStatusChange).not.toHaveBeenCalledWith(toBeUpdated, proposalUpdate.status, request.user);
          expect(eventEngineService.handleProposalStatusChange).not.toHaveBeenCalled();
        } else {
          expect(validateStatusChange).toHaveBeenCalledWith(toBeUpdated, proposalUpdate.status, request.user);
          expect(eventEngineService.handleProposalStatusChange).toHaveBeenCalledWith(saveResult);
        }
      },
    );

    describe('the marked file of page 3 (S4)', () => {
      const proposalId = 'proposalId';
      const stored = { key: 'GEMTEX', formVersion: 2, variableFile: { blobName: 'old-blob' } };
      const storedApplication = (save: jest.Mock) =>
        ({
          _id: proposalId,
          status: ProposalStatus.Draft,
          version: { mayor: 0, minor: 1 },
          configuredDataSources: [{ ...stored }],
          save,
        }) as any as ProposalDocument;
      const update = { _id: proposalId, status: ProposalStatus.Draft } as any as ProposalUpdateDto;
      const currentFile = (blobName?: string) =>
        ProposalModel.findById.mockReturnValueOnce({
          lean: jest.fn().mockResolvedValue({
            configuredDataSources: [{ key: 'GEMTEX', variableFile: blobName ? { blobName } : undefined }],
          }),
        });

      it('saves only while the stored file is still the one the save loaded', async () => {
        const application = storedApplication(jest.fn().mockResolvedValue({ toObject: () => ({ _id: proposalId }) }));
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(application);

        await proposalCrudService.update(proposalId, update, request.user);

        expect(application.$where).toEqual({
          $and: [{ configuredDataSources: { $elemMatch: { key: 'GEMTEX', 'variableFile.blobName': 'old-blob' } } }],
        });
      });

      it('answers 409 when the upload route changed the file during the save', async () => {
        const missed = new MongooseError.DocumentNotFoundError('Proposal');
        jest
          .spyOn(proposalCrudService, 'findDocument')
          .mockResolvedValueOnce(storedApplication(jest.fn().mockRejectedValue(missed)));
        currentFile('new-blob');

        await expect(proposalCrudService.update(proposalId, update, request.user)).rejects.toBeInstanceOf(
          ConflictException,
        );
      });

      it('passes the error on when the file did not change', async () => {
        const missed = new MongooseError.DocumentNotFoundError('Proposal');
        jest
          .spyOn(proposalCrudService, 'findDocument')
          .mockResolvedValueOnce(storedApplication(jest.fn().mockRejectedValue(missed)));
        currentFile('old-blob');

        await expect(proposalCrudService.update(proposalId, update, request.user)).rejects.toBe(missed);
      });

      it('passes any other save error on without a look at the file', async () => {
        const failure = new Error('network');
        jest
          .spyOn(proposalCrudService, 'findDocument')
          .mockResolvedValueOnce(storedApplication(jest.fn().mockRejectedValue(failure)));

        await expect(proposalCrudService.update(proposalId, update, request.user)).rejects.toBe(failure);
        expect(ProposalModel.findById).not.toHaveBeenCalled();
      });
    });

    describe('answers of a configured data source (FDPG-7)', () => {
      const proposalId = 'proposalId';
      const part = { key: 'GEMTEX', formVersion: 2, answers: { field: 'value' } };
      let formDefinitionService: jest.Mocked<FormDefinitionService>;
      let guideService: jest.Mocked<GuideService>;

      const storedApplication = () =>
        ({
          _id: proposalId,
          status: ProposalStatus.Draft,
          version: { mayor: 0, minor: 1 },
          configuredDataSources: [{ ...part }],
          save: jest.fn().mockReturnValue({ toObject: jest.fn().mockReturnValue({ _id: proposalId }) }),
        }) as any as ProposalDocument;

      beforeEach(() => {
        formDefinitionService = proposalCrudService['formDefinitionService'] as jest.Mocked<FormDefinitionService>;
        guideService = proposalCrudService['guideService'] as jest.Mocked<GuideService>;
      });

      it('checks the answers on a save without requiring every answer', async () => {
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(storedApplication());
        const update = { _id: proposalId, status: ProposalStatus.Draft } as any as ProposalUpdateDto;

        await proposalCrudService.update(proposalId, update, request.user);

        expect(formDefinitionService.checkConfiguredAnswers).toHaveBeenCalledWith(
          expect.objectContaining({ key: 'GEMTEX', formVersion: 2 }),
          { requireComplete: false, application: undefined },
        );
      });

      it('requires every required answer at the hand-in on page 9', async () => {
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(storedApplication());
        guideService.confirmFinalCheck.mockResolvedValueOnce({ statements: [] } as any);
        const update = {
          _id: proposalId,
          status: ProposalStatus.FdpgCheck,
          finalCheck: { statements: [] },
        } as any as ProposalUpdateDto;

        await proposalCrudService.update(proposalId, update, request.user);

        expect(formDefinitionService.checkConfiguredAnswers).toHaveBeenCalledWith(expect.anything(), {
          requireComplete: true,
          // FDPG-7: the application itself, for the basic fields the data source made required.
          application: expect.objectContaining({ _id: proposalId }),
        });
      });

      it("checks the statements of the part's form version with the shared ones at the hand-in (FDPG-6)", async () => {
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(storedApplication());
        const statements = [{ statementId: 'ds-1', text: { de: 'Ja', en: 'Yes' } }];
        formDefinitionService.getReleasedVersion.mockResolvedValueOnce({
          key: 'GEMTEX',
          version: 1,
          statements,
        } as any);
        guideService.confirmFinalCheck.mockResolvedValueOnce({ statements: [], dataSources: [] } as any);
        const finalCheck = { confirmedStatementIds: ['ds-1'] };
        const update = { _id: proposalId, status: ProposalStatus.FdpgCheck, finalCheck } as any as ProposalUpdateDto;

        await proposalCrudService.update(proposalId, update, request.user);

        expect(guideService.confirmFinalCheck).toHaveBeenCalledWith(finalCheck, [
          { key: 'GEMTEX', formVersion: 2, statements },
        ]);
      });

      it('stores for a duplicate only the answers its form version takes', async () => {
        const proposal = { configuredDataSources: [{ ...part, answers: { field: 'value', gone: 'x' } }] };
        formDefinitionService.checkConfiguredAnswers.mockResolvedValueOnce({ field: 'value' });

        await proposalCrudService['checkConfiguredAnswers'](proposal as any as ProposalDocument, false, true);

        expect(formDefinitionService.checkConfiguredAnswers).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ requireComplete: false, dropUnfit: true }),
        );
        expect(proposal.configuredDataSources[0].answers).toEqual({ field: 'value' });
      });

      it('does not save an application whose answers do not fit the form', async () => {
        const stored = storedApplication();
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(stored);
        formDefinitionService.checkConfiguredAnswers.mockRejectedValueOnce(new BadRequestException('bad answers'));
        const update = { _id: proposalId, status: ProposalStatus.Draft } as any as ProposalUpdateDto;

        await expect(proposalCrudService.update(proposalId, update, request.user)).rejects.toThrow(BadRequestException);
        expect(stored.save).not.toHaveBeenCalled();
      });
    });

    describe('the variables of a Method B data source (FDPG-32)', () => {
      const part = { key: 'RKI_PANEL', formVersion: 1, answers: {} };
      const held = [{ fileId: 'f1', wave: '2024', version: '1.0', variables: ['age'] }];
      const sent = [{ fileId: 'f1', variables: ['age', 'sex'] }];

      const updateConfigured = async (status: ProposalStatus) => {
        const toBeUpdated = {
          _id: 'proposalId',
          status: ProposalStatus.Draft,
          selectedDataSources: [],
          configuredDataSources: [{ ...part, waveSelections: held }],
          save: jest.fn().mockReturnValue({ toObject: jest.fn().mockReturnValue({}) }),
        } as any as ProposalDocument;
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(toBeUpdated);
        // The merge is mocked in this file: apply the sent part the way the real merge replaces it.
        (mergeProposal as jest.Mock).mockImplementationOnce((target, source) => {
          target.configuredDataSources = source.configuredDataSources;
        });
        await proposalCrudService.update(
          'proposalId',
          {
            _id: 'proposalId',
            status,
            selectedDataSources: [],
            configuredDataSources: [{ ...part, waveSelections: sent }],
          } as any as ProposalUpdateDto,
          request.user,
        );
        return toBeUpdated;
      };

      it('checks the sent selection against what the application held, as a draft save', async () => {
        const updated = await updateConfigured(ProposalStatus.Draft);

        expect(researcherDictionaryService.checkSelections).toHaveBeenCalledWith('RKI_PANEL', sent, held, false);
        expect(updated.configuredDataSources[0].waveSelections).toEqual(sent);
      });

      it('checks it as a hand-in when the application moves to the FDPG office', async () => {
        await updateConfigured(ProposalStatus.FdpgCheck);

        expect(researcherDictionaryService.checkSelections).toHaveBeenCalledWith('RKI_PANEL', sent, held, true);
      });

      it('never checks an MII application', async () => {
        const toBeUpdated = {
          _id: 'proposalId',
          status: ProposalStatus.Draft,
          selectedDataSources: ['MII'],
          save: jest.fn().mockReturnValue({ toObject: jest.fn().mockReturnValue({}) }),
        } as any as ProposalDocument;
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(toBeUpdated);

        await proposalCrudService.update(
          'proposalId',
          { _id: 'proposalId', status: ProposalStatus.FdpgCheck, selectedDataSources: ['MII'] } as any,
          request.user,
        );

        expect(researcherDictionaryService.checkSelections).not.toHaveBeenCalled();
      });
    });

    describe('the data holders a researcher chooses (FDPG-26)', () => {
      const part = { key: 'GEMTEX', formVersion: 1, answers: {} };

      const updateHolders = async (sentIds: string[] | undefined, heldIds?: string[]) => {
        const toBeUpdated = {
          _id: 'proposalId',
          status: ProposalStatus.Draft,
          selectedDataSources: [],
          configuredDataSources: [{ ...part, dataHolderIds: heldIds }],
          save: jest.fn().mockReturnValue({ toObject: jest.fn().mockReturnValue({}) }),
        } as any as ProposalDocument;
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(toBeUpdated);
        (mergeProposal as jest.Mock).mockImplementationOnce((target, source) => {
          target.configuredDataSources = source.configuredDataSources;
        });
        await proposalCrudService.update(
          'proposalId',
          {
            _id: 'proposalId',
            status: ProposalStatus.Draft,
            selectedDataSources: [],
            configuredDataSources: [{ ...part, dataHolderIds: sentIds }],
          } as any as ProposalUpdateDto,
          request.user,
        );
        return toBeUpdated.configuredDataSources[0].dataHolderIds;
      };

      const holders = (firstDataHolderId: string, dataHolderIds: string[]) =>
        (proposalCrudService as any).dataSourceConfigService.findByKey.mockResolvedValue({
          key: 'GEMTEX',
          firstDataHolderId,
          dataHolderIds,
        });

      it('keeps no choice when none is sent: "All data holders"', async () => {
        expect(await updateHolders(undefined)).toBeUndefined();
        expect(await updateHolders([])).toBeUndefined();
      });

      it('keeps the chosen data holders of the data source, each once', async () => {
        holders('h1', ['h1', 'h2', 'h3']);

        expect(await updateHolders(['h2', 'h3', 'h2'])).toEqual(['h2', 'h3']);
      });

      it('refuses a data holder that does not hold the data source', async () => {
        holders('h1', ['h1', 'h2']);

        await expect(updateHolders(['h2', 'other'])).rejects.toThrow(BadRequestException);
      });

      it('keeps a data holder the application already held, even once it left the data source', async () => {
        holders('h1', ['h1', 'h2']);

        expect(await updateHolders(['h2', 'h9'], ['h9'])).toEqual(['h2', 'h9']);
      });

      it('keeps no choice for a data source with one data holder', async () => {
        holders('h1', ['h1']);

        expect(await updateHolders(['h1'])).toBeUndefined();
      });
    });

    describe('the free-text answer of page 3', () => {
      const part = { key: 'DIFE', formVersion: 1, answers: {} };

      const updateConfigured = async (status: ProposalStatus, variableText?: string) => {
        const toBeUpdated = {
          _id: 'proposalId',
          status: ProposalStatus.Draft,
          selectedDataSources: [],
          configuredDataSources: [{ ...part }],
          save: jest.fn().mockReturnValue({ toObject: jest.fn().mockReturnValue({}) }),
        } as any as ProposalDocument;
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(toBeUpdated);
        // The merge is mocked in this file: apply the sent part the way the real merge replaces it.
        (mergeProposal as jest.Mock).mockImplementationOnce((target, source) => {
          target.configuredDataSources = source.configuredDataSources;
        });
        await proposalCrudService.update(
          'proposalId',
          {
            _id: 'proposalId',
            status,
            selectedDataSources: [],
            configuredDataSources: [{ ...part, variableText }],
          } as any as ProposalUpdateDto,
          request.user,
        );
        return toBeUpdated;
      };

      it('stores the text the check gives back, as a draft save', async () => {
        const updated = await updateConfigured(ProposalStatus.Draft, '  Blood counts  ');

        expect(variablesSettingsService.checkText).toHaveBeenCalledWith(
          expect.objectContaining({ key: 'DIFE', formVersion: 1 }),
          false,
        );
        expect(updated.configuredDataSources[0].variableText).toBe('Blood counts');
      });

      it('checks it as a hand-in when the application moves to the FDPG office', async () => {
        await updateConfigured(ProposalStatus.FdpgCheck, 'Blood counts');

        expect(variablesSettingsService.checkText).toHaveBeenCalledWith(expect.anything(), true);
      });

      it('does not save an application whose text the check refused', async () => {
        variablesSettingsService.checkText.mockRejectedValueOnce(new BadRequestException('missing'));

        await expect(updateConfigured(ProposalStatus.FdpgCheck)).rejects.toThrow(BadRequestException);
      });

      it('never checks an MII application', async () => {
        const toBeUpdated = {
          _id: 'proposalId',
          status: ProposalStatus.Draft,
          selectedDataSources: ['MII'],
          save: jest.fn().mockReturnValue({ toObject: jest.fn().mockReturnValue({}) }),
        } as any as ProposalDocument;
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(toBeUpdated);

        await proposalCrudService.update(
          'proposalId',
          { _id: 'proposalId', status: ProposalStatus.FdpgCheck, selectedDataSources: ['MII'] } as any,
          request.user,
        );

        expect(variablesSettingsService.checkText).not.toHaveBeenCalled();
      });
    });

    describe('status e-mail and website record', () => {
      const proposalId = 'proposalId';

      const updateStatus = async (oldStatus: ProposalStatus, newStatus: ProposalStatus) => {
        const saveResult = { status: newStatus, toObject: jest.fn().mockReturnValue({}) };
        const toBeUpdated = {
          _id: proposalId,
          status: oldStatus,
          save: jest.fn().mockReturnValue(saveResult),
        } as any as ProposalDocument;
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(toBeUpdated);

        await proposalCrudService.update(
          proposalId,
          { _id: proposalId, status: newStatus } as any as ProposalUpdateDto,
          request.user,
        );
        return saveResult;
      };

      test.each([
        [ProposalStatus.DataResearch, ProposalStatus.FinishedProject, true],
        [ProposalStatus.ExpectDataDelivery, ProposalStatus.FinishedProject, true],
        [ProposalStatus.FinishedProject, ProposalStatus.DataResearch, true],
        [ProposalStatus.FinishedProject, ProposalStatus.Contracting, false],
        [ProposalStatus.FinishedProject, ProposalStatus.ExpectDataDelivery, false],
      ])('from %s to %s sends the status e-mail: %p', async (oldStatus, newStatus, sendsEmail) => {
        const saveResult = await updateStatus(oldStatus, newStatus);

        expect(eventEngineService.handleProposalStatusChange).toHaveBeenCalledTimes(sendsEmail ? 1 : 0);
        expect(statusChangeService.updateLinkedRegistration).toHaveBeenCalledTimes(1);
        expect(statusChangeService.updateLinkedRegistration).toHaveBeenCalledWith(saveResult);
      });

      it('does not touch the website record when the status stays the same', async () => {
        await updateStatus(ProposalStatus.Draft, ProposalStatus.Draft);

        expect(statusChangeService.updateLinkedRegistration).not.toHaveBeenCalled();
        expect(eventEngineService.handleProposalStatusChange).not.toHaveBeenCalled();
      });
    });

    describe('isInternalRegistration', () => {
      const proposalId = 'proposalId';

      // bodyExtras holds what the request body adds; the validation pipe turns a body without
      // registerInfo into a DTO whose registerInfo key exists and is undefined.
      const updateWith = async (storedRegisterInfo: unknown, bodyExtras: Record<string, unknown>) => {
        const proposalUpdate = {
          _id: proposalId,
          status: ProposalStatus.Draft,
          projectAbbreviation: 'test',
          ...bodyExtras,
        } as any as ProposalUpdateDto;
        const toBeUpdated = {
          _id: proposalId,
          status: ProposalStatus.Draft,
          type: ProposalType.RegisteringForm,
          ...(storedRegisterInfo ? { registerInfo: storedRegisterInfo } : {}),
          save: jest.fn().mockReturnValue({ toObject: jest.fn().mockReturnValue({}) }),
        } as any as ProposalDocument;
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(toBeUpdated);

        await proposalCrudService.update(proposalId, proposalUpdate, request.user);

        expect(mergeProposal).toHaveBeenCalledWith(toBeUpdated, proposalUpdate);
        return proposalUpdate;
      };

      it('should keep true for a copied registration when the body sends false', async () => {
        const merged = await updateWith(
          { isInternalRegistration: true, originalProposalId: 'originalId' },
          { registerInfo: { isInternalRegistration: false, originalProposalId: 'originalId', projectUrl: 'url' } },
        );

        expect(merged.registerInfo).toEqual({
          isInternalRegistration: true,
          originalProposalId: 'originalId',
          projectUrl: 'url',
        });
      });

      it('should keep false for a form registration when the body sends true', async () => {
        const merged = await updateWith(
          { isInternalRegistration: false },
          { registerInfo: { isInternalRegistration: true, projectUrl: 'url' } },
        );

        expect(merged.registerInfo).toEqual({ isInternalRegistration: false, projectUrl: 'url' });
      });

      it('should store false when nothing is stored and the body sends true', async () => {
        const merged = await updateWith(undefined, { registerInfo: { isInternalRegistration: true } });

        expect(merged.registerInfo).toEqual({ isInternalRegistration: false });
      });

      it('should change nothing when the body sends the stored value', async () => {
        const body = { isInternalRegistration: true, originalProposalId: 'originalId', projectUrl: 'url' };
        const expected = JSON.parse(JSON.stringify(body));

        const merged = await updateWith(
          { isInternalRegistration: true, originalProposalId: 'originalId' },
          { registerInfo: body },
        );

        expect(merged).toEqual({
          _id: proposalId,
          status: ProposalStatus.Draft,
          projectAbbreviation: 'test',
          registerInfo: expected,
        });
      });

      it('should not add registerInfo to a body without it', async () => {
        const merged = await updateWith({ isInternalRegistration: true }, {});

        expect(merged.registerInfo).toBeUndefined();
      });

      it.each([
        ['undefined', undefined],
        ['null', null],
      ])('should keep the stored registerInfo of a copy when the body sends %s', async (_label, value) => {
        const merged = await updateWith(
          { isInternalRegistration: true, originalProposalId: 'originalId' },
          { registerInfo: value },
        );

        expect('registerInfo' in merged).toBe(false);
      });

      it('should leave a missing registerInfo as today for a form registration', async () => {
        const merged = await updateWith({ isInternalRegistration: false }, { registerInfo: undefined });

        expect('registerInfo' in merged).toBe(true);
        expect(merged.registerInfo).toBeUndefined();
      });
    });
  });

  describe('delete', () => {
    it('should delete a proposal', async () => {
      const proposalId = 'proposalId';
      const proposal = { _id: proposalId } as any as ProposalDocument;
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposal);

      await proposalCrudService.delete(proposalId, request.user);

      expect(sharedService.deleteProposalWithDependencies).toHaveBeenCalledWith(proposal, request.user);
    });
  });

  describe('duplicate', () => {
    it('should duplicate a proposal', async () => {
      const proposalId = 'proposalId';
      const proposalContent = { _id: proposalId, status: ProposalStatus.FdpgCheck, projectAbbreviation: 'test' } as any;
      const expectedProposal = {
        ...proposalContent,
        status: ProposalStatus.Draft,
        projectAbbreviation: 'test-Copy(2)',
      } as any;
      const proposal = {
        ...proposalContent,
        toObject: function () {
          return JSON.parse(JSON.stringify(this));
        },
      } as any as ProposalDocument;
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposal);
      jest.spyOn(proposalCrudService, 'checkUnique').mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      jest
        .spyOn(proposalCrudService, 'create')
        .mockImplementationOnce((toBeSaved, _user) => Promise.resolve(toBeSaved as any as ProposalGetDto));

      const result = await proposalCrudService.duplicate(proposalId, request.user);

      expect(proposalCrudService.checkUnique).toHaveBeenCalledTimes(2);
      expect(proposalCrudService.create).toHaveBeenCalledWith(expectedProposal, request.user, []);
      expect(result).toEqual(expectedProposal);
    });

    it('copies an application to a configured data source without an abbreviation without one (FDPG-7)', async () => {
      const parts = [{ key: 'GEMTEX', formVersion: 1, answers: {} }];
      const proposal = {
        _id: 'proposalId',
        status: ProposalStatus.Draft,
        configuredDataSources: parts,
        toObject: function () {
          return JSON.parse(JSON.stringify(this));
        },
      } as any as ProposalDocument;
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposal);
      jest.spyOn(proposalCrudService, 'checkUnique');
      jest
        .spyOn(proposalCrudService, 'create')
        .mockImplementationOnce((toBeSaved, _user) => Promise.resolve(toBeSaved as any as ProposalGetDto));

      await proposalCrudService.duplicate('proposalId', request.user);

      expect(proposalCrudService.checkUnique).not.toHaveBeenCalled();
      const [toBeSaved, , copiedParts] = (proposalCrudService.create as jest.Mock).mock.calls[0];
      expect(toBeSaved.projectAbbreviation).toBeUndefined();
      expect(copiedParts).toEqual(parts);
    });
  });

  describe('checkUnique', () => {
    test.each(['proposalId', undefined])('should check if proposal is unique', async (proposalId?: string) => {
      const checkUniqueProposalDto = { projectAbbreviation: 'projectAbbreviation' } as any as CheckUniqueProposalDto;
      ProposalModel.exists.mockResolvedValueOnce(true);

      const filter = {
        ...checkUniqueProposalDto,
      } as any;

      if (proposalId) {
        filter._id = { $ne: proposalId };
      }

      const result = await proposalCrudService.checkUnique(checkUniqueProposalDto, proposalId);

      expect(result).toEqual(false);
      expect(ProposalModel.exists).toHaveBeenCalledWith(filter);
    });

    test.each(['', '   ', undefined])(
      'finds no clash for an empty abbreviation, which is never stored (FDPG-7): %p',
      async (projectAbbreviation?: string) => {
        const result = await proposalCrudService.checkUnique({ projectAbbreviation } as CheckUniqueProposalDto, 'id');

        expect(result).toBe(true);
        expect(ProposalModel.exists).not.toHaveBeenCalled();
      },
    );
  });

  describe('getStatistics', () => {
    it('should calculate statistics with priority counts for researcher', async () => {
      const researcherRequest = {
        user: {
          userId: 'userId',
          singleKnownRole: Role.Researcher,
          email: 'researcher@test.com',
        },
      } as FdpgRequest;

      const now = new Date();
      const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);

      const mockProposals = [
        { dueDateForStatus: yesterday }, // critical (overdue)
        { dueDateForStatus: tomorrow }, // high (has due date)
        { dueDateForStatus: null }, // low (no due date)
      ];

      ProposalModel.find = jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(mockProposals),
      });

      const result = await proposalCrudService.getStatistics(researcherRequest.user);

      expect(result).toHaveProperty('panels');
      expect(result).toHaveProperty('total');
      expect(result.panels[PanelQuery.Draft]).toEqual({
        critical: 1,
        high: 1,
        medium: 0,
        low: 1,
        total: 3,
      });
    });

    it('should calculate statistics for multiple panels', async () => {
      const researcherRequest = {
        user: {
          userId: 'userId',
          singleKnownRole: Role.Researcher,
          email: 'researcher@test.com',
        },
      } as FdpgRequest;

      const mockDraftProposals = [{ dueDateForStatus: null }, { dueDateForStatus: null }];
      const mockPendingProposals = [{ dueDateForStatus: new Date(Date.now() + 24 * 60 * 60 * 1000) }];

      ProposalModel.find = jest.fn().mockImplementation(() => ({
        lean: jest.fn().mockImplementation(() => {
          const callCount = (ProposalModel.find as jest.Mock).mock.calls.length;
          if (callCount === 1) return Promise.resolve(mockDraftProposals);
          if (callCount === 2) return Promise.resolve(mockPendingProposals);
          return Promise.resolve([]);
        }),
      }));

      const result = await proposalCrudService.getStatistics(researcherRequest.user);

      expect(result.panels[PanelQuery.Draft].total).toBe(2);
      expect(result.panels[PanelQuery.Draft].low).toBe(2);
      expect(result.panels[PanelQuery.ResearcherPending].total).toBe(1);
      expect(result.panels[PanelQuery.ResearcherPending].high).toBe(1);
    });

    it('should return correct total count', async () => {
      const researcherRequest = {
        user: {
          userId: 'userId',
          singleKnownRole: Role.Researcher,
          email: 'researcher@test.com',
        },
      } as FdpgRequest;

      ProposalModel.find = jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([{}, {}, {}]),
      });

      const result = await proposalCrudService.getStatistics(researcherRequest.user);

      expect(result.total).toBeGreaterThan(0);
    });

    it('should handle proposals with no due dates as low priority', async () => {
      const researcherRequest = {
        user: {
          userId: 'userId',
          singleKnownRole: Role.Researcher,
          email: 'researcher@test.com',
        },
      } as FdpgRequest;

      const mockProposals = [{ dueDateForStatus: null }, { dueDateForStatus: undefined }, { dueDateForStatus: null }];

      ProposalModel.find = jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(mockProposals),
      });

      const result = await proposalCrudService.getStatistics(researcherRequest.user);

      expect(result.panels[PanelQuery.Draft].low).toBe(3);
      expect(result.panels[PanelQuery.Draft].critical).toBe(0);
      expect(result.panels[PanelQuery.Draft].high).toBe(0);
    });

    it('should handle proposals with overdue dates as critical', async () => {
      const researcherRequest = {
        user: {
          userId: 'userId',
          singleKnownRole: Role.Researcher,
          email: 'researcher@test.com',
        },
      } as FdpgRequest;

      const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const lastWeek = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

      const mockProposals = [{ dueDateForStatus: yesterday }, { dueDateForStatus: lastWeek }];

      ProposalModel.find = jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue(mockProposals),
      });

      const result = await proposalCrudService.getStatistics(researcherRequest.user);

      expect(result.panels[PanelQuery.Draft].critical).toBe(2);
      expect(result.panels[PanelQuery.Draft].high).toBe(0);
    });
  });
});
