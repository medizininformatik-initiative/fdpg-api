import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { EventEngineService } from 'src/modules/event-engine/event-engine.service';
import { StorageService } from 'src/modules/storage/storage.service';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { NoErrorThrownError, getError } from 'test/get-error';
import { InitContractingDto } from '../../dto/proposal/init-contracting.dto';
import { SetDizApprovalDto } from '../../dto/set-diz-approval.dto';
import { SetUacApprovalDto } from '../../dto/set-uac-approval.dto';
import { SignContractDto } from '../../dto/sign-contract.dto';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { UseCaseUpload } from '../../enums/upload-type.enum';
import { ProposalDocument } from '../../schema/proposal.schema';
import { addContractSign } from '../../utils/add-contract-sign.util';
import {
  addDizApproval,
  addDizApprovalWithCondition,
  addDizConditionApproval,
  addUacApprovalWithCondition,
} from '../../utils/add-location-vote.util';
import {
  addHistoryItemForContractSign,
  addHistoryItemForContractUpdate,
  addHistoryItemForDizApproval,
  addHistoryItemForDizConditionReviewApproval,
  addHistoryItemForLocationProjectComponentsChange,
  addHistoryItemForRevertLocationVote,
  addHistoryItemForStatus,
  addHistoryItemForUacApproval,
} from '../../utils/proposal-history.util';
import { addUpload } from '../../utils/proposal.utils';
import { revertLocationVote } from '../../utils/revert-location-vote.util';
import { validateContractSign, validateContractSkip } from '../../utils/validate-contract-sign.util';
import { validateStatusChange } from '../../utils/validate-status-change.util';
import { validateUploadDeletion } from '../../utils/validate-upload-deletion.util';
import {
  validateDizApproval,
  validateDizConditionApproval,
  validateRevertLocationVote,
  validateUacApproval,
} from '../../utils/validate-vote.util';
import { SetDizConditionApprovalDto } from '../../dto/set-diz-condition-approval.dto';
import { ProposalContractingService } from '../proposal-contracting.service';
import { ProposalCrudService } from '../proposal-crud.service';
import { ProposalUploadService } from '../proposal-upload.service';
import { StatusChangeService } from '../status-change.service';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { LocationService } from 'src/modules/location/service/location.service';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import { validateLocation, validateLocations } from 'src/modules/location/util/validate-location.util';
import { addContractSkip } from '../../utils/add-contract-skip.util';
import { FdpgTaskType } from '../../enums/fdpg-task-type.enum';
import { clearLocationsVotes } from '../../utils/location-flow.util';
import { addFdpgTaskAndReturnId } from '../../utils/add-fdpg-task.util';
import { SetLocationProjectComponentsDto } from '../../dto/set-location-project-components.dto';

jest.mock('class-transformer', () => {
  const original = jest.requireActual('class-transformer');
  return {
    ...original,
    plainToClass: jest.fn().mockImplementation((cls, plain) => plain),
  };
});

jest.mock('../../utils/validate-vote.util', () => ({
  validateDizApproval: jest.fn(),
  validateDizConditionApproval: jest.fn(),
  validateUacApproval: jest.fn(),
  validateRevertLocationVote: jest.fn(),
}));

jest.mock('../../utils/add-location-vote.util', () => ({
  addDizApproval: jest.fn(),
  addUacApproval: jest.fn(),
  addUacApprovalWithCondition: jest.fn(),
  addDizConditionReview: jest.fn(),
  addDizConditionApproval: jest.fn(),
  addDizApprovalWithCondition: jest.fn(),
}));
jest.mock('../../utils/revert-location-vote.util', () => ({
  revertLocationVote: jest.fn(),
}));

jest.mock('../../utils/proposal-history.util', () => ({
  addHistoryItemForContractSign: jest.fn(),
  addHistoryItemForDizApproval: jest.fn(),
  addHistoryItemForDizConditionReviewApproval: jest.fn(),
  addHistoryItemForStatus: jest.fn(),
  addHistoryItemForUacApproval: jest.fn(),
  addHistoryItemForUacCondition: jest.fn(),
  addHistoryItemForRevertLocationVote: jest.fn(),
  addHistoryItemForContractUpdate: jest.fn(),
  addHistoryItemForLocationProjectComponentsChange: jest.fn(),
}));

jest.mock('../../utils/proposal.utils', () => ({
  addUpload: jest.fn(),
  getBlobName: jest.fn().mockReturnValue('blobName'),
}));

jest.mock('../../utils/validate-status-change.util', () => ({
  validateStatusChange: jest.fn(),
}));

jest.mock('../../utils/validate-upload-deletion.util', () => ({
  validateUploadDeletion: jest.fn(),
}));

jest.mock('../../utils/validate-contract-sign.util', () => ({
  validateContractSign: jest.fn(),
}));

jest.mock('../../utils/add-contract-sign.util', () => ({
  addContractSign: jest.fn(),
}));

const userGroups = ['group'];
jest.mock('src/shared/utils/user-group.utils', () => ({
  convertUserToGroups: jest.fn().mockImplementation(() => userGroups),
}));

jest.mock('../../utils/location-flow.util', () => ({
  clearLocationsVotes: jest.fn(),
}));

jest.mock('../../utils/add-fdpg-task.util', () => ({
  addFdpgTaskAndReturnId: jest.fn(),
}));

describe('ProposalContractingService', () => {
  let proposalContractingService: ProposalContractingService;

  let proposalCrudService: jest.Mocked<ProposalCrudService>;
  let eventEngineService: jest.Mocked<EventEngineService>;
  let storageService: jest.Mocked<StorageService>;
  let statusChangeService: jest.Mocked<StatusChangeService>;
  let proposalUploadService: jest.Mocked<ProposalUploadService>;
  let locationService: jest.Mocked<LocationService>;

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

  const mockLookup = {
    'loc-1': { _id: 'loc-1', name: 'Location 1' },
  };

  const proposalId = 'proposalId';
  const proposalContent = {
    _id: proposalId,
    projectAbbreviation: 'projectAbbreviation',
    status: ProposalStatus.LocationCheck,
  };
  const getProposalDocument = () => {
    const proposalDocument = {
      ...proposalContent,
      save: jest.fn().mockImplementation(function () {
        return JSON.parse(JSON.stringify(this));
      }),
    };
    return proposalDocument as any as ProposalDocument;
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProposalContractingService,
        {
          provide: ProposalCrudService,
          useValue: {
            findDocument: jest.fn(),
          },
        },
        {
          provide: EventEngineService,
          useValue: {
            handleProposalDizApproval: jest.fn(),
            handleProposalSecondDizApproval: jest.fn(),
            handleProposalUacApproval: jest.fn(),
            handleProposalStatusChange: jest.fn(),
            handleProposalContractSign: jest.fn(),
          },
        },
        {
          provide: StorageService,
          useValue: {
            uploadFile: jest.fn(),
          },
        },
        {
          provide: StatusChangeService,
          useValue: {
            handleEffects: jest.fn(),
          },
        },
        {
          provide: ProposalUploadService,
          useValue: {
            handleEffects: jest.fn(),
            deleteUpload: jest.fn(),
          },
        },
        {
          provide: LocationService,
          useValue: {
            findAllLookUpMap: jest.fn().mockResolvedValue(mockLookup),
          },
        },
      ],
      imports: [],
    }).compile();

    proposalContractingService = module.get<ProposalContractingService>(ProposalContractingService);
    proposalCrudService = module.get<ProposalCrudService>(ProposalCrudService) as jest.Mocked<ProposalCrudService>;
    eventEngineService = module.get<EventEngineService>(EventEngineService) as jest.Mocked<EventEngineService>;
    storageService = module.get<StorageService>(StorageService) as jest.Mocked<StorageService>;
    statusChangeService = module.get<StatusChangeService>(StatusChangeService) as jest.Mocked<StatusChangeService>;
    proposalUploadService = module.get<ProposalUploadService>(
      ProposalUploadService,
    ) as jest.Mocked<ProposalUploadService>;
    locationService = module.get<LocationService>(LocationService) as jest.Mocked<LocationService>;
  });

  it('should be defined', () => {
    expect(proposalContractingService).toBeDefined();
  });

  describe('setDizApproval', () => {
    it('should set the diz approval', async () => {
      const proposalDocument = getProposalDocument();
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      const vote = {
        value: true,
      } as SetDizApprovalDto;

      await proposalContractingService.setDizApproval(proposalId, vote, request.user);

      expect(validateDizApproval).toHaveBeenCalledWith(proposalDocument, request.user);
      expect(addDizApproval).toHaveBeenCalledWith(proposalDocument, request.user, vote);
      expect(addHistoryItemForDizApproval).toHaveBeenCalledWith(proposalDocument, request.user, vote.value);
      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
      expect(eventEngineService.handleProposalDizApproval).toHaveBeenCalledWith(
        proposalContent,
        vote.value,
        request.user.miiLocation,
      );
    });
  });

  describe('dizConditionApproval', () => {
    const dizUser = { ...request.user, singleKnownRole: Role.DizMember, roles: [Role.DizMember] };

    it('loads the proposal for modification and validates the answer', async () => {
      const proposalDocument = getProposalDocument();
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
      const vote = { value: true, dataAmount: 10, conditionReasoning: '' } as SetDizConditionApprovalDto;

      await proposalContractingService.dizConditionApproval(proposalId, vote, dizUser);

      expect(proposalCrudService.findDocument).toHaveBeenCalledWith(proposalId, dizUser, undefined, true);
      expect(validateDizConditionApproval).toHaveBeenCalledWith(proposalDocument, dizUser);
    });

    it('stores an approval with condition text as a conditional approval', async () => {
      const proposalDocument = getProposalDocument();
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
      const vote = { value: true, dataAmount: 10, conditionReasoning: 'Anonymised only' } as SetDizConditionApprovalDto;

      await proposalContractingService.dizConditionApproval(proposalId, vote, dizUser);

      expect(addDizApprovalWithCondition).toHaveBeenCalledWith(
        proposalDocument,
        dizUser.miiLocation,
        vote,
        vote.conditionReasoning,
      );
      expect(addDizConditionApproval).not.toHaveBeenCalled();
      expect(addHistoryItemForDizConditionReviewApproval).toHaveBeenCalledWith(proposalDocument, dizUser, true, true);
    });

    it.each(['', '   ', undefined])(
      'stores an approval with condition text %p as an approval without condition',
      async (conditionReasoning) => {
        const proposalDocument = getProposalDocument();
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
        const vote = { value: true, dataAmount: 10, conditionReasoning } as SetDizConditionApprovalDto;

        await proposalContractingService.dizConditionApproval(proposalId, vote, dizUser);

        expect(addDizConditionApproval).toHaveBeenCalledWith(proposalDocument, dizUser, vote);
        expect(addDizApprovalWithCondition).not.toHaveBeenCalled();
        expect(addHistoryItemForDizConditionReviewApproval).toHaveBeenCalledWith(
          proposalDocument,
          dizUser,
          true,
          false,
        );
      },
    );

    it('stores a decline as an answer without condition', async () => {
      const proposalDocument = getProposalDocument();
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
      const vote = { value: false, declineReason: 'No capacity' } as SetDizConditionApprovalDto;

      await proposalContractingService.dizConditionApproval(proposalId, vote, dizUser);

      expect(addDizConditionApproval).toHaveBeenCalledWith(proposalDocument, dizUser, vote);
      expect(addDizApprovalWithCondition).not.toHaveBeenCalled();
      expect(addHistoryItemForDizConditionReviewApproval).toHaveBeenCalledWith(proposalDocument, dizUser, false, false);
    });

    it('saves the proposal and sends the second DIZ approval event', async () => {
      const proposalDocument = getProposalDocument();
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
      const vote = { value: true, dataAmount: 10, conditionReasoning: '' } as SetDizConditionApprovalDto;

      await proposalContractingService.dizConditionApproval(proposalId, vote, dizUser);

      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
      expect(eventEngineService.handleProposalSecondDizApproval).toHaveBeenCalledWith(
        proposalDocument,
        true,
        dizUser.miiLocation,
      );
    });

    describe('project components', () => {
      const ID_A = '6741f0c2a1b2c3d4e5f60711';
      const ID_B = '6741f0c2a1b2c3d4e5f60712';
      const getDocumentWithComponents = () =>
        ({
          ...getProposalDocument(),
          projectComponents: [
            { _id: ID_A, name: 'Alpha', crossedOut: false },
            { _id: ID_B, name: 'Beta', crossedOut: false },
          ],
          conditionalApprovals: [],
          uacApprovals: [],
        }) as any as ProposalDocument;

      const expectRefusedWithoutSaving = async (
        proposalDocument: ProposalDocument,
        vote: SetDizConditionApprovalDto,
      ) => {
        const error = await getError(async () =>
          proposalContractingService.dizConditionApproval(proposalId, vote, dizUser),
        );

        expect(error).toBeInstanceOf(ValidationException);
        expect((error as ValidationException).validationErrors[0].code).toBe(
          BadRequestError.ProjectComponentSelectionInvalid,
        );
        expect(addDizConditionApproval).not.toHaveBeenCalled();
        expect(addDizApprovalWithCondition).not.toHaveBeenCalled();
        expect(addHistoryItemForDizConditionReviewApproval).not.toHaveBeenCalled();
        expect(proposalDocument.save).not.toHaveBeenCalled();
        expect(eventEngineService.handleProposalSecondDizApproval).not.toHaveBeenCalled();
        return error as ValidationException;
      };

      it('normalises the answer before the vote utils run and derives the ids from the numbers', async () => {
        const proposalDocument = getDocumentWithComponents();
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
        const vote = {
          value: true,
          dataAmount: 100,
          projectComponentIds: [ID_A],
          projectComponentDataAmounts: [
            { projectComponentId: ID_B, dataAmount: 40 },
            { projectComponentId: ID_A, dataAmount: 60 },
          ],
        } as SetDizConditionApprovalDto;
        (addDizConditionApproval as jest.Mock).mockImplementationOnce((_proposal, _user, receivedVote) => {
          expect(receivedVote.projectComponentIds).toEqual([ID_A, ID_B]);
          expect(receivedVote.projectComponentDataAmounts).toEqual([
            { projectComponentId: ID_A, dataAmount: 60 },
            { projectComponentId: ID_B, dataAmount: 40 },
          ]);
        });

        await proposalContractingService.dizConditionApproval(proposalId, vote, dizUser);

        expect(addDizConditionApproval).toHaveBeenCalledTimes(1);
        expect(proposalDocument.save).toHaveBeenCalledTimes(1);
      });

      it('passes both lists to a conditional approval', async () => {
        const proposalDocument = getDocumentWithComponents();
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
        const vote = {
          value: true,
          dataAmount: 10,
          conditionReasoning: 'Anonymised only',
          projectComponentDataAmounts: [{ projectComponentId: ID_B, dataAmount: 10 }],
        } as SetDizConditionApprovalDto;

        await proposalContractingService.dizConditionApproval(proposalId, vote, dizUser);

        expect(addDizApprovalWithCondition).toHaveBeenCalledWith(
          proposalDocument,
          dizUser.miiLocation,
          expect.objectContaining({
            projectComponentIds: [ID_B],
            projectComponentDataAmounts: [{ projectComponentId: ID_B, dataAmount: 10 }],
          }),
          'Anonymised only',
        );
      });

      it('drops the components of a decline', async () => {
        const proposalDocument = getDocumentWithComponents();
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
        const vote = {
          value: false,
          declineReason: 'No',
          projectComponentIds: [ID_A],
          projectComponentDataAmounts: [{ projectComponentId: ID_A, dataAmount: 1 }],
        } as SetDizConditionApprovalDto;

        await proposalContractingService.dizConditionApproval(proposalId, vote, dizUser);

        expect(vote.projectComponentIds).toBeUndefined();
        expect(vote.projectComponentDataAmounts).toBeUndefined();
        expect(addDizConditionApproval).toHaveBeenCalledWith(proposalDocument, dizUser, vote);
      });

      it.each([
        ['only projectComponentIds', { projectComponentIds: [ID_A] }],
        ['no components at all', {}],
      ])('refuses a positive answer with %s on a project with components', async (_label, fields) => {
        const proposalDocument = getDocumentWithComponents();
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
        const vote = { value: true, dataAmount: 10, ...fields } as SetDizConditionApprovalDto;

        const error = await expectRefusedWithoutSaving(proposalDocument, vote);

        expect(error.validationErrors[0].constraint).toBe('projectComponentDataAmountsRequired');
        expect(error.validationErrors[0].property).toBe('projectComponentDataAmounts');
      });

      it('refuses projectComponentIds without numbers on a project without components', async () => {
        const proposalDocument = { ...getProposalDocument(), conditionalApprovals: [], uacApprovals: [] } as any;
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
        const vote = { value: true, dataAmount: 10, projectComponentIds: [ID_A] } as SetDizConditionApprovalDto;

        await expectRefusedWithoutSaving(proposalDocument, vote);
      });

      it('refuses a selection without a tick', async () => {
        const proposalDocument = getDocumentWithComponents();
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
        const vote = { value: true, dataAmount: 10, projectComponentDataAmounts: [] } as SetDizConditionApprovalDto;

        await expectRefusedWithoutSaving(proposalDocument, vote);
      });

      it('refuses a component number above the total', async () => {
        const proposalDocument = getDocumentWithComponents();
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
        const vote = {
          value: true,
          dataAmount: 10,
          projectComponentDataAmounts: [{ projectComponentId: ID_A, dataAmount: 11 }],
        } as SetDizConditionApprovalDto;

        const error = await expectRefusedWithoutSaving(proposalDocument, vote);

        expect(error.validationErrors[0].constraint).toBe('projectComponentDataAmountAboveTotal');
      });
    });

    it('saves nothing when the vote validation refuses the answer', async () => {
      const proposalDocument = getProposalDocument();
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
      (validateDizConditionApproval as jest.Mock).mockImplementationOnce(() => {
        throw new ForbiddenException();
      });
      const vote = { value: true, dataAmount: 10 } as SetDizConditionApprovalDto;

      await expect(proposalContractingService.dizConditionApproval(proposalId, vote, dizUser)).rejects.toThrow(
        ForbiddenException,
      );
      expect(addDizConditionApproval).not.toHaveBeenCalled();
      expect(proposalDocument.save).not.toHaveBeenCalled();
      expect(eventEngineService.handleProposalSecondDizApproval).not.toHaveBeenCalled();
    });
  });

  describe('setUacApproval', () => {
    test.each([true, false])('should set the uac approval', async (withFile: boolean) => {
      const file = withFile ? ({ buffer: 'buffer' } as any as Express.Multer.File) : undefined;
      const proposalDocument = getProposalDocument();
      const vote = {
        value: true,
        dataAmount: 1234,
      } as SetUacApprovalDto;

      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await proposalContractingService.setUacApproval(proposalId, vote, file, request.user);

      expect(validateUacApproval).toHaveBeenCalledWith(proposalDocument, request.user);
      expect(addHistoryItemForUacApproval).toHaveBeenCalledWith(proposalDocument, request.user, vote.value, withFile);
      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
      expect(eventEngineService.handleProposalUacApproval).toHaveBeenCalledWith(
        proposalContent,
        vote.value,
        request.user.miiLocation,
      );

      if (withFile) {
        expect(addUpload).toHaveBeenCalledWith(proposalDocument, expect.objectContaining({ blobName: 'blobName' }));
        expect(addUacApprovalWithCondition).toHaveBeenCalledWith(
          proposalDocument,
          request.user,
          vote,
          expect.objectContaining({ blobName: 'blobName' }),
          undefined,
        );
        expect(storageService.uploadFile).toHaveBeenCalledWith(
          'blobName',
          file,
          request.user,
          UseCaseUpload.ContractCondition,
        );
      } else {
        expect(addUacApprovalWithCondition).toHaveBeenCalledWith(
          proposalDocument,
          request.user,
          vote,
          undefined,
          undefined,
        );
      }
    });
  });

  describe('setLocationProjectComponents', () => {
    const ID_A = '6741f0c2a1b2c3d4e5f60711';
    const ID_B = '6741f0c2a1b2c3d4e5f60712';
    const dizUser = { ...request.user, singleKnownRole: Role.DizMember, roles: [Role.DizMember], miiLocation: 'UKT' };
    const amounts = (...entries: Array<[string, number]>) =>
      entries.map(([projectComponentId, dataAmount]) => ({ projectComponentId, dataAmount }));
    const dto = (...entries: Array<[string, number]>) =>
      ({ projectComponentDataAmounts: amounts(...entries) }) as SetLocationProjectComponentsDto;
    const getLocationAnswersOf = (proposal: ProposalDocument) => [
      ...(proposal.conditionalApprovals ?? []).filter((answer) => answer.location === 'UKT'),
      ...(proposal.uacApprovals ?? []).filter((answer) => answer.location === 'UKT'),
    ];

    const signedAt = new Date('2026-12-01T10:00:00Z');
    const reviewedAt = new Date('2026-11-30T10:00:00Z');

    // UKT answered with a condition that FDPG has not reviewed yet and has not signed. Only the signature copies a
    // condition into uacApprovals, and a signed location is refused, so UKT has no uacApprovals entry here. UKHD
    // signed a plain approval; its entry must stay untouched.
    const getDocument = (overrides: Record<string, unknown> = {}) => {
      const condition = {
        location: 'UKT',
        dataAmount: 100,
        isAccepted: false,
        conditionReasoning: 'Anonymised only',
        isContractSigned: false,
        projectComponentIds: [ID_A],
        projectComponentDataAmounts: amounts([ID_A, 60]),
      };
      return {
        ...getProposalDocument(),
        status: ProposalStatus.Contracting,
        projectComponents: [
          { _id: ID_A, name: 'Alpha', crossedOut: false },
          { _id: ID_B, name: 'Beta', crossedOut: false },
        ],
        conditionalApprovals: [condition],
        uacApprovals: [{ location: 'UKHD', dataAmount: 5, projectComponentIds: [ID_B] }],
        signedContracts: ['UKHD'],
        uacApprovedLocations: ['UKHD'],
        requestedButExcludedLocations: [],
        totalPromisedDataAmount: 105,
        ...overrides,
      } as any as ProposalDocument;
    };

    it.each([ProposalStatus.LocationCheck, ProposalStatus.Contracting])(
      'changes the components of a condition FDPG has not reviewed in %s',
      async (status) => {
        const proposalDocument = getDocument({ status });
        jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

        await proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_B, 40], [ID_A, 70]), dizUser);

        expect(proposalCrudService.findDocument).toHaveBeenCalledWith(proposalId, dizUser, undefined, true);
        const condition = proposalDocument.conditionalApprovals[0];
        expect(condition.projectComponentIds).toEqual([ID_A, ID_B]);
        expect(condition.projectComponentDataAmounts).toEqual(amounts([ID_A, 70], [ID_B, 40]));
        expect(proposalDocument.uacApprovals[0].projectComponentIds).toEqual([ID_B]);
        expect(addHistoryItemForLocationProjectComponentsChange).toHaveBeenCalledTimes(1);
        expect(addHistoryItemForLocationProjectComponentsChange).toHaveBeenCalledWith(proposalDocument, dizUser);
        expect(proposalDocument.save).toHaveBeenCalledTimes(1);
      },
    );

    it('leaves the vote, the condition, the review state and the signatures unchanged', async () => {
      const proposalDocument = getDocument();
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_B, 100]), dizUser);

      expect(proposalDocument.signedContracts).toEqual(['UKHD']);
      expect(proposalDocument.uacApprovedLocations).toEqual(['UKHD']);
      expect(proposalDocument.totalPromisedDataAmount).toBe(105);
      const condition = proposalDocument.conditionalApprovals[0] as any;
      expect(condition.isContractSigned).toBe(false);
      expect(condition.signedAt).toBeUndefined();
      expect(condition.dataAmount).toBe(100);
      expect(condition.isAccepted).toBe(false);
      expect(condition.reviewedAt).toBeUndefined();
      expect(condition.conditionReasoning).toBe('Anonymised only');
      expect(clearLocationsVotes).not.toHaveBeenCalled();
      expect(addDizConditionApproval).not.toHaveBeenCalled();
      expect(addDizApprovalWithCondition).not.toHaveBeenCalled();
      expect(eventEngineService.handleProposalSecondDizApproval).not.toHaveBeenCalled();
    });

    it('changes a plain approval (no condition) in CONTRACTING before the location signs', async () => {
      const proposalDocument = getDocument({
        conditionalApprovals: [],
        uacApprovals: [
          {
            location: 'UKT',
            dataAmount: 100,
            isContractSigned: false,
            projectComponentIds: [ID_A],
            projectComponentDataAmounts: amounts([ID_A, 60]),
          },
          { location: 'UKHD', dataAmount: 5, projectComponentIds: [ID_B] },
        ],
      });
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_A, 60], [ID_B, 30]), dizUser);

      const [ukt, ukhd] = proposalDocument.uacApprovals as any[];
      expect(ukt.projectComponentIds).toEqual([ID_A, ID_B]);
      expect(ukt.projectComponentDataAmounts).toEqual(amounts([ID_A, 60], [ID_B, 30]));
      expect(ukt.isContractSigned).toBe(false);
      expect(ukt.dataAmount).toBe(100);
      expect(ukhd.projectComponentIds).toEqual([ID_B]);
      expect(proposalDocument.signedContracts).toEqual(['UKHD']);
      expect(addHistoryItemForLocationProjectComponentsChange).toHaveBeenCalledTimes(1);
      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
    });

    it('adds numbers to an answer that has ticks but no numbers', async () => {
      const proposalDocument = getDocument({
        status: ProposalStatus.LocationCheck,
        conditionalApprovals: [],
        uacApprovals: [{ location: 'UKT', dataAmount: 100, projectComponentIds: [ID_A] }],
        signedContracts: [],
      });
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_A, 60]), dizUser);

      expect(proposalDocument.uacApprovals[0].projectComponentDataAmounts).toEqual(amounts([ID_A, 60]));
      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
    });

    it('saves nothing and adds no history entry when nothing changed', async () => {
      const proposalDocument = getDocument();
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_A, 60]), dizUser);

      expect(proposalDocument.save).not.toHaveBeenCalled();
      expect(addHistoryItemForLocationProjectComponentsChange).not.toHaveBeenCalled();
    });

    it('saves a change of a number only', async () => {
      const proposalDocument = getDocument();
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_A, 61]), dizUser);

      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
      expect(addHistoryItemForLocationProjectComponentsChange).toHaveBeenCalledTimes(1);
    });

    it.each([
      ProposalStatus.Draft,
      ProposalStatus.FdpgCheck,
      ProposalStatus.ExpectDataDelivery,
      ProposalStatus.DataResearch,
      ProposalStatus.FinishedProject,
    ])('refuses the change in %s', async (status) => {
      const proposalDocument = getDocument({ status });
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await expect(
        proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_B, 4]), dizUser),
      ).rejects.toThrow(ForbiddenException);
      expect(proposalDocument.save).not.toHaveBeenCalled();
    });

    it('refuses the change when the project is locked (findDocument refuses)', async () => {
      jest.spyOn(proposalCrudService, 'findDocument').mockRejectedValueOnce(new ForbiddenException('locked'));

      await expect(
        proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_B, 4]), dizUser),
      ).rejects.toThrow(ForbiddenException);
    });

    it.each([
      ['a location without an answer', { conditionalApprovals: [], uacApprovals: [] }],
      [
        'a condition that FDPG declined',
        {
          conditionalApprovals: [{ location: 'UKT', dataAmount: 100, isAccepted: false, reviewedAt }],
          uacApprovals: [],
          signedContracts: [],
        },
      ],
      ['an excluded location', { requestedButExcludedLocations: ['UKT'] }],
      [
        'a location with only a draft condition from its UAC',
        {
          conditionalApprovals: [],
          uacApprovals: [],
          signedContracts: [],
          locationConditionDraft: [{ location: 'UKT' }],
        },
      ],
    ])('refuses %s', async (_label, overrides) => {
      const proposalDocument = getDocument(overrides);
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await expect(
        proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_B, 4]), dizUser),
      ).rejects.toThrow(new ForbiddenException('The location has no approval to change'));
      expect(proposalDocument.save).not.toHaveBeenCalled();
    });

    // Decisions D2 and D3 (TMF, 14 December 2026): no change after FDPG's acceptance or after the signature.
    it.each([
      [
        'a condition that FDPG accepted',
        {
          conditionalApprovals: [{ location: 'UKT', dataAmount: 100, isAccepted: true, reviewedAt }],
          uacApprovals: [],
          signedContracts: [],
        },
      ],
      [
        'a location that signed without condition',
        {
          conditionalApprovals: [],
          uacApprovals: [{ location: 'UKT', dataAmount: 100, isContractSigned: true, signedAt }],
          signedContracts: ['UKT'],
        },
      ],
      [
        'a location listed in signedContracts whose answer has no signature flag',
        {
          conditionalApprovals: [],
          uacApprovals: [{ location: 'UKT', dataAmount: 100, isContractSigned: false }],
          signedContracts: ['UKT'],
        },
      ],
      [
        'a location whose answer is signed but that is missing from signedContracts',
        {
          conditionalApprovals: [],
          uacApprovals: [{ location: 'UKT', dataAmount: 100, isContractSigned: true, signedAt }],
          signedContracts: [],
        },
      ],
      [
        'a location that signed after FDPG accepted its condition',
        (() => {
          const condition = {
            location: 'UKT',
            dataAmount: 100,
            isAccepted: true,
            reviewedAt,
            isContractSigned: true,
            signedAt,
            projectComponentIds: [ID_A],
            projectComponentDataAmounts: amounts([ID_A, 60]),
          };
          return { conditionalApprovals: [condition], uacApprovals: [{ ...condition }], signedContracts: ['UKT'] };
        })(),
      ],
    ])('refuses %s', async (_label, overrides) => {
      const proposalDocument = getDocument(overrides);
      const before = JSON.stringify(getLocationAnswersOf(proposalDocument));
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await expect(
        proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_B, 4]), dizUser),
      ).rejects.toThrow(new ForbiddenException("The location's answer can no longer be changed"));
      expect(JSON.stringify(getLocationAnswersOf(proposalDocument))).toBe(before);
      expect(addHistoryItemForLocationProjectComponentsChange).not.toHaveBeenCalled();
      expect(proposalDocument.save).not.toHaveBeenCalled();
    });

    it('allows a condition FDPG has not reviewed yet', async () => {
      const proposalDocument = getDocument({
        status: ProposalStatus.LocationCheck,
        conditionalApprovals: [{ location: 'UKT', dataAmount: 100, isAccepted: false }],
        uacApprovals: [],
        signedContracts: [],
      });
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await proposalContractingService.setLocationProjectComponents(proposalId, dto([ID_B, 4]), dizUser);

      expect(proposalDocument.conditionalApprovals[0].projectComponentIds).toEqual([ID_B]);
      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['a number above the total', dto([ID_A, 101]), 'projectComponentDataAmountAboveTotal'],
      ['number 0', dto([ID_A, 0]), 'projectComponentDataAmountInvalid'],
      ['no tick', dto(), 'projectComponentActiveRequired'],
    ])('refuses %s with the selection error', async (_label, body, constraint) => {
      const proposalDocument = getDocument();
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      const error = await getError(async () =>
        proposalContractingService.setLocationProjectComponents(proposalId, body, dizUser),
      );

      expect(error).toBeInstanceOf(ValidationException);
      expect((error as ValidationException).validationErrors[0]).toEqual(
        expect.objectContaining({ code: BadRequestError.ProjectComponentSelectionInvalid, constraint }),
      );
      expect(proposalDocument.save).not.toHaveBeenCalled();
    });
  });

  describe('revertLocationVote', () => {
    it('should revert the location vote', async () => {
      const proposalDocument = getProposalDocument();
      const location = 'UKL';
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await proposalContractingService.revertLocationVote(proposalId, request.user.miiLocation, request.user);

      expect(validateRevertLocationVote).toHaveBeenCalledWith(proposalDocument, location, request.user);
      expect(revertLocationVote).toHaveBeenCalledWith(
        proposalDocument,
        request.user.miiLocation,
        request.user,
        proposalUploadService,
      );
      expect(addHistoryItemForRevertLocationVote).toHaveBeenCalledWith(
        proposalDocument,
        request.user,
        request.user.miiLocation,
      );
      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
    });
  });

  describe('initContracting', () => {
    test.each([true, false])('should init the contracting', async (isValidStatus: boolean) => {
      const proposalStatus = isValidStatus ? ProposalStatus.LocationCheck : ProposalStatus.Draft;
      const proposalDocument = { ...getProposalDocument(), status: proposalStatus } as any as ProposalDocument;
      const expectedDocument = { ...proposalDocument, status: ProposalStatus.Contracting };

      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
      const file = { buffer: 'buffer' } as any as Express.Multer.File;
      const selectedLocations = { locations: ['MRI'] } as any as InitContractingDto;

      await proposalContractingService.initContracting(proposalId, file, selectedLocations, request.user);

      expect(validateStatusChange).toHaveBeenCalledWith(
        proposalDocument,
        ProposalStatus.Contracting,
        request.user,
        !isValidStatus,
      );
      expect(storageService.uploadFile).toHaveBeenCalledWith(
        'blobName',
        file,
        request.user,
        UseCaseUpload.ContractDraft,
      );
      expect(addUpload).toHaveBeenCalledWith(proposalDocument, expect.objectContaining({ blobName: 'blobName' }));
      expect(statusChangeService.handleEffects).toHaveBeenCalledWith(expectedDocument, proposalStatus, request.user, [
        'MRI',
      ]);
      expect(addHistoryItemForStatus).toHaveBeenCalledWith(expectedDocument, request.user, proposalStatus);
      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
      expect(eventEngineService.handleProposalStatusChange).toHaveBeenCalledWith(
        JSON.parse(JSON.stringify(expectedDocument)),
      );
    });
  });

  describe('signContract', () => {
    test.each([true, false])('should sign the contract', async (decision: boolean) => {
      const proposalDocument = getProposalDocument();
      const vote = {
        value: decision,
      } as SignContractDto;

      const file = { buffer: 'buffer' } as any as Express.Multer.File;

      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await proposalContractingService.signContract(proposalId, vote, file, request.user);

      expect(validateContractSign).toHaveBeenCalledWith(proposalDocument, request.user, vote, file);
      expect(addContractSign).toHaveBeenCalledWith(proposalDocument, vote, request.user);

      expect(addHistoryItemForContractSign).toHaveBeenCalledWith(proposalDocument, request.user, vote.value);
      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
      expect(eventEngineService.handleProposalContractSign).toHaveBeenCalledWith(
        JSON.parse(JSON.stringify(proposalDocument)),
        vote.value,
        request.user,
      );
    });
  });

  describe('markConditionAsAccepted', () => {
    const conditionId = 'conditionId';
    const testCases = [
      {
        condition: {
          _id: { toString: () => 'conditionId' },
          reviewedAt: undefined,
        },
        shouldThrow: undefined,
      },
      {
        condition: {
          _id: { toString: () => 'otherConditionId' },
          reviewedAt: new Date(),
        },
        shouldThrow: NotFoundException,
      },
      {
        condition: {
          _id: { toString: () => 'conditionId' },
          reviewedAt: new Date(),
        },
        shouldThrow: ForbiddenException,
      },
    ];
    test.each(testCases)('should mark the condition as accepted', async (testCase) => {
      const proposalDocument = {
        ...getProposalDocument(),
        save: jest.fn().mockImplementation(function () {
          return {
            ...this,
            toObject: jest.fn().mockReturnValue(this),
          };
        }),
      } as any as ProposalDocument;

      const proposalWithConditions = {
        ...proposalDocument,
        conditionalApprovals: [testCase.condition],
      } as any as ProposalDocument;
      const isAccepted = true;
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalWithConditions);

      if (testCase.shouldThrow) {
        const serviceCall = proposalContractingService.markUacConditionAsAccepted(
          proposalId,
          conditionId,
          isAccepted,
          request.user,
        );
        const error = await getError(async () => await serviceCall);

        expect(error).toBeDefined();
        expect(error).not.toBeInstanceOf(NoErrorThrownError);
        expect(error).toBeInstanceOf(testCase.shouldThrow);
      } else {
        await proposalContractingService.markUacConditionAsAccepted(proposalId, conditionId, isAccepted, request.user);
        expect(proposalDocument.save).toHaveBeenCalledTimes(1);
      }
    });
  });

  describe('updateContract', () => {
    it('should update the contract', async () => {
      const proposalDocument = {
        ...getProposalDocument(),
        status: ProposalStatus.Contracting,
      } as any as ProposalDocument;
      const contractDraftReplaceId = 'contractDraftReplaceId';

      const file = { buffer: 'buffer' } as any as Express.Multer.File;

      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await proposalContractingService.updateContractDraft(proposalId, file, contractDraftReplaceId, request.user);

      expect(proposalUploadService.deleteUpload).toHaveBeenCalledWith(
        proposalDocument,
        contractDraftReplaceId,
        request.user,
      );
      expect(addUpload).toHaveBeenCalledTimes(1);
      expect(addHistoryItemForContractUpdate).toHaveBeenCalledTimes(1);
      expect(proposalDocument.save).toHaveBeenCalledTimes(1);
    });

    it('should keep the existing draft when the replacement file is rejected', async () => {
      const contractDraftReplaceId = 'contractDraftReplaceId';
      const existingUpload = { _id: contractDraftReplaceId, blobName: 'existingBlobName' };
      const proposalDocument = {
        ...getProposalDocument(),
        status: ProposalStatus.Contracting,
        uploads: [existingUpload],
      } as any as ProposalDocument;

      const file = { buffer: 'buffer' } as any as Express.Multer.File;

      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
      proposalUploadService.deleteUpload.mockImplementation(async (proposal: any, uploadId: string) => {
        proposal.uploads = proposal.uploads.filter((upload: { _id: string }) => upload._id !== uploadId);
      });
      storageService.uploadFile.mockRejectedValueOnce(new ForbiddenException('File rejected'));

      await expect(
        proposalContractingService.updateContractDraft(proposalId, file, contractDraftReplaceId, request.user),
      ).rejects.toThrow(ForbiddenException);

      expect(proposalUploadService.deleteUpload).not.toHaveBeenCalled();
      expect(proposalDocument.uploads).toEqual([existingUpload]);
      expect(addUpload).not.toHaveBeenCalled();
      expect(proposalDocument.save).not.toHaveBeenCalled();
    });

    it('checks that the old draft may be removed before it stores the new one (S11)', async () => {
      const contractDraftReplaceId = 'contractDraftReplaceId';
      const existingUpload = { _id: contractDraftReplaceId, blobName: 'existingBlobName' };
      const proposalDocument = {
        ...getProposalDocument(),
        status: ProposalStatus.Contracting,
        uploads: [existingUpload],
      } as any as ProposalDocument;
      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);
      (validateUploadDeletion as jest.Mock).mockImplementationOnce(() => {
        throw new ForbiddenException('Not yours');
      });

      await expect(
        proposalContractingService.updateContractDraft(
          proposalId,
          { buffer: 'buffer' } as any as Express.Multer.File,
          contractDraftReplaceId,
          request.user,
        ),
      ).rejects.toThrow(ForbiddenException);

      expect(validateUploadDeletion).toHaveBeenCalledWith(proposalDocument, existingUpload, request.user);
      expect(storageService.uploadFile).not.toHaveBeenCalled();
      expect(proposalDocument.save).not.toHaveBeenCalled();
    });

    it('should throw', async () => {
      const proposalDocument = {
        ...getProposalDocument(),
        status: ProposalStatus.FdpgCheck,
      } as any as ProposalDocument;
      const contractDraftReplaceId = 'contractDraftReplaceId';

      const file = { buffer: 'buffer' } as any as Express.Multer.File;

      jest.spyOn(proposalCrudService, 'findDocument').mockResolvedValueOnce(proposalDocument);

      await expect(
        proposalContractingService.updateContractDraft(proposalId, file, contractDraftReplaceId, request.user),
      ).rejects.toThrow(ValidationException);
    });
  });

  describe('skipContract', () => {
    describe('addContractSkip', () => {
      const loc1 = 'loc-1';
      const loc2 = 'loc-2';

      let mockProposal: any;

      beforeEach(() => {
        mockProposal = {
          uacApprovals: [
            { location: loc1, dataAmount: 100, isContractSigned: false },
            { location: loc2, dataAmount: 200, isContractSigned: false },
          ],
          conditionalApprovals: [],
          signedContracts: [],
          uacApprovedLocations: [loc1, loc2],
          totalContractedDataAmount: 0,
          statusChangeToLocationContractingAt: null,
        };
      });

      it('should update proposal-level contract flags', () => {
        addContractSkip(mockProposal, [loc1], request.user);

        expect(mockProposal.statusChangeToLocationContractingAt).toBeInstanceOf(Date);
        expect(mockProposal.contractRejectedByResearcher).toBe(false);
        expect(mockProposal.contractAcceptedByResearcher).toBe(true);
        expect(mockProposal.contractingSkipped).toBe(true);
      });

      it('should sign specific location, update data amount, and clear votes', () => {
        addContractSkip(mockProposal, [loc1], request.user);

        const modifiedVote = mockProposal.uacApprovals.find((v) => v.location === loc1 && v.isContractSigned === true);

        expect(modifiedVote).toBeDefined();
        expect(modifiedVote.signedByOwnerId).toBe(request.user.userId);
        expect(modifiedVote.signedAt).toBeInstanceOf(Date);
        expect(modifiedVote.isContractSigned).toBe(true);

        expect(clearLocationsVotes).toHaveBeenCalledWith(mockProposal, loc1);

        expect(mockProposal.signedContracts).toContain(loc1);

        expect(mockProposal.totalContractedDataAmount).toBe(100);
      });

      it('should handle multiple locations', () => {
        addContractSkip(mockProposal, [loc1, loc2], request.user);

        expect(mockProposal.signedContracts).toEqual(expect.arrayContaining([loc1, loc2]));
        expect(mockProposal.totalContractedDataAmount).toBe(300); // 100 + 200
        expect(clearLocationsVotes).toHaveBeenCalledTimes(2);
      });

      it('should use conditionalApprovals if uacApprovals missing', () => {
        const conditionalLoc = 'loc-cond';
        const condVote = { location: conditionalLoc, dataAmount: 50 };

        mockProposal.uacApprovals = [];
        mockProposal.conditionalApprovals = [condVote];
        mockProposal.uacApprovedLocations = [conditionalLoc];

        addContractSkip(mockProposal, [conditionalLoc], request.user);

        expect(mockProposal.signedContracts).toContain(conditionalLoc);
        expect(mockProposal.totalContractedDataAmount).toBe(50);
        expect(mockProposal.uacApprovals).toContain(condVote);
      });

      it('should complete contracting if all locations processed', () => {
        mockProposal.uacApprovedLocations = [];

        addContractSkip(mockProposal, [loc1], request.user);

        expect(mockProposal.isContractingComplete).toBe(true);
        expect(addFdpgTaskAndReturnId).toHaveBeenCalledWith(mockProposal, FdpgTaskType.ContractComplete);
      });
    });

    describe('validateLocation(s)', () => {
      describe('validateLocation', () => {
        it('should resolve if location exists', async () => {
          await expect(validateLocation(locationService, 'loc-1')).resolves.not.toThrow();
        });

        it('should throw NotFoundException if location missing', async () => {
          await expect(validateLocation(locationService, 'loc-99')).rejects.toThrow(NotFoundException);
        });
      });

      describe('validateLocations', () => {
        it('should resolve if all locations exist', async () => {
          await expect(validateLocations(locationService, ['loc-1'])).resolves.not.toThrow();
        });

        it('should throw if any location is missing', async () => {
          await expect(validateLocations(locationService, ['loc-1', 'loc-99'])).rejects.toThrow(NotFoundException);
        });
      });
    });
  });
});
