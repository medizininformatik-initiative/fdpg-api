import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { SetDizApprovalDto } from '../../dto/set-diz-approval.dto';
import { SetUacApprovalDto } from '../../dto/set-uac-approval.dto';
import { UploadDto } from '../../dto/upload.dto';
import { FdpgTaskType } from '../../enums/fdpg-task-type.enum';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { ProposalDocument } from '../../schema/proposal.schema';
import { ConditionalApproval } from '../../schema/sub-schema/conditional-approval.schema';
import { addFdpgTaskAndReturnId, removeFdpgTask } from '../add-fdpg-task.util';
import {
  addDizApproval,
  addDizApprovalWithCondition,
  addDizConditionApproval,
  addUacApprovalWithCondition,
  addDizConditionReview,
} from '../add-location-vote.util';
import { clearLocationsVotes } from '../location-flow.util';
import { SetDizConditionApprovalDto } from '../../dto/set-diz-condition-approval.dto';

jest.mock('../location-flow.util', () => ({
  clearLocationsVotes: jest.fn(),
}));

jest.mock('../add-fdpg-task.util', () => ({
  addFdpgTaskAndReturnId: jest.fn().mockReturnValue('taskId'),
  removeFdpgTask: jest.fn(),
}));

describe('addLocationVoteUtil', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });
  const requestContent = {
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

  const getRequest = () => JSON.parse(JSON.stringify(requestContent)) as FdpgRequest;

  const proposalId = 'proposalId';

  const proposalContent = {
    _id: proposalId,
    projectAbbreviation: 'projectAbbreviation',
    status: ProposalStatus.FdpgCheck,
    requestedData: {},
    dizApprovedLocations: [],
    requestedButExcludedLocations: [],
    locationConditionDraft: [],
    conditionalApprovals: [],
    uacApprovedLocations: [],
    openDizConditionChecks: [],
    uacApprovals: [],
    declineReasons: [],
  };
  const getProposalDocument = () => {
    const proposalDocument = {
      ...JSON.parse(JSON.stringify(proposalContent)),
    };
    return proposalDocument as any as ProposalDocument;
  };

  describe('addDizApproval', () => {
    it('should add the diz Approval', () => {
      const proposal = getProposalDocument();
      const request = getRequest();
      const vote = new SetDizApprovalDto();
      vote.value = true;

      addDizApproval(proposal, request.user, vote);

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, request.user.miiLocation);
      expect(proposal.dizApprovedLocations).toEqual([request.user.miiLocation]);
    });

    it('should add the diz decline', () => {
      const proposal = getProposalDocument();
      const request = getRequest();
      const vote = new SetDizApprovalDto();
      vote.value = false;
      vote.declineReason = 'declineReason';

      addDizApproval(proposal, request.user, vote);

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, request.user.miiLocation);
      expect(proposal.dizApprovedLocations).not.toEqual([request.user.miiLocation]);
      expect(proposal.requestedButExcludedLocations).toEqual([request.user.miiLocation]);
      expect(proposal.declineReasons.length).toEqual(1);
      expect(proposal.declineReasons[0].location).toEqual(request.user.miiLocation);
      expect(proposal.declineReasons[0].reason).toEqual(vote.declineReason);
    });
  });

  describe('addUacApproval', () => {
    it('should add the uac Approval', () => {
      const proposal = getProposalDocument();

      const request = getRequest();
      const vote = new SetUacApprovalDto();
      vote.value = true;

      const upload = {
        _id: 'uploadId',
      } as any as UploadDto;
      addUacApprovalWithCondition(proposal, request.user, vote, upload);

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, request.user.miiLocation);
      expect(proposal.openDizConditionChecks).toEqual([request.user.miiLocation]);
      expect(proposal.locationConditionDraft.length).toEqual(1);
      expect(proposal.locationConditionDraft[0].location).toEqual(request.user.miiLocation);
      expect(proposal.locationConditionDraft[0].isContractSigned).toEqual(false);
    });

    it('should add the uac decline', () => {
      const proposal = getProposalDocument();
      proposal.numberOfRequestedLocations = 1;
      proposal.conditionalApprovals = [];
      const request = getRequest();
      const vote = new SetUacApprovalDto();
      vote.value = false;
      vote.declineReason = 'declineReason';

      const upload = {
        _id: 'uploadId',
      } as any as UploadDto;
      addUacApprovalWithCondition(proposal, request.user, vote, upload);

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, request.user.miiLocation);

      expect(proposal.uacApprovedLocations).not.toEqual([request.user.miiLocation]);
      expect(proposal.openDizConditionChecks).not.toEqual([request.user.miiLocation]);
      expect(proposal.requestedButExcludedLocations).toEqual([request.user.miiLocation]);
    });
  });

  describe('addDizConditionalApproval', () => {
    it('should add the uac Approval', () => {
      const proposal = getProposalDocument();
      const request = getRequest();
      const vote = new SetDizConditionApprovalDto();
      vote.value = true;
      vote.dataAmount = 100;

      addDizConditionApproval(proposal, request.user, vote);

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, request.user.miiLocation);
      expect(proposal.openDizConditionChecks).toEqual([]);
      expect(proposal.openDizConditionChecks.length).toEqual(0);
      expect(proposal.uacApprovals[0].location).toEqual(request.user.miiLocation);
      expect(proposal.uacApprovals[0].dataAmount).toEqual(vote.dataAmount);
      expect(proposal.uacApprovals[0].isContractSigned).toEqual(false);
      expect(proposal.locationConditionDraft?.length ?? 0).toEqual(0);
      expect(proposal.totalPromisedDataAmount).toEqual(vote.dataAmount);
    });

    it('should add the uac decline', () => {
      const proposal = getProposalDocument();
      proposal.numberOfRequestedLocations = 1;
      const request = getRequest();
      const vote = new SetUacApprovalDto();
      vote.value = false;
      vote.declineReason = 'declineReason';

      addDizConditionApproval(proposal, request.user, vote);

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, request.user.miiLocation);
      expect(addFdpgTaskAndReturnId).toHaveBeenCalledWith(proposal, FdpgTaskType.UacApprovalComplete);

      expect(proposal.dizApprovedLocations).not.toEqual([request.user.miiLocation]);
      expect(proposal.requestedButExcludedLocations).toEqual([request.user.miiLocation]);
      expect(proposal.declineReasons.length).toEqual(1);
      expect(proposal.declineReasons[0].location).toEqual(request.user.miiLocation);
      expect(proposal.declineReasons[0].reason).toEqual(vote.declineReason);
    });
  });

  describe('addDizConditionalApproval', () => {
    it('should add the uac Approval', () => {
      const proposal = getProposalDocument();
      const request = getRequest();
      const vote = new SetDizConditionApprovalDto();
      vote.value = true;
      vote.dataAmount = 100;

      addDizConditionApproval(proposal, request.user, vote);

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, request.user.miiLocation);
      expect(proposal.openDizConditionChecks).toEqual([]);
      expect(proposal.openDizConditionChecks.length).toEqual(0);
      expect(proposal.uacApprovals[0].location).toEqual(request.user.miiLocation);
      expect(proposal.uacApprovals[0].dataAmount).toEqual(vote.dataAmount);
      expect(proposal.uacApprovals[0].isContractSigned).toEqual(false);
      expect(proposal.locationConditionDraft?.length ?? 0).toEqual(0);
      expect(proposal.totalPromisedDataAmount).toEqual(vote.dataAmount);
    });

    it('should add the uac decline', () => {
      const proposal = getProposalDocument();
      proposal.numberOfRequestedLocations = 1;
      const request = getRequest();
      const vote = new SetUacApprovalDto();
      vote.value = false;
      vote.declineReason = 'declineReason';

      addDizConditionApproval(proposal, request.user, vote);

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, request.user.miiLocation);
      expect(addFdpgTaskAndReturnId).toHaveBeenCalledWith(proposal, FdpgTaskType.UacApprovalComplete);

      expect(proposal.dizApprovedLocations).not.toEqual([request.user.miiLocation]);
      expect(proposal.requestedButExcludedLocations).toEqual([request.user.miiLocation]);
      expect(proposal.declineReasons.length).toEqual(1);
      expect(proposal.declineReasons[0].location).toEqual(request.user.miiLocation);
      expect(proposal.declineReasons[0].reason).toEqual(vote.declineReason);
    });
  });

  describe('addDizApprovalWithCondition', () => {
    it('should store the conditional approval and replace the earlier answers of the location', () => {
      const proposal = getProposalDocument();
      const location = 'UKL';
      proposal.locationConditionDraft = [{ location, conditionReasoning: 'draft' } as ConditionalApproval];
      proposal.conditionalApprovals = [
        { location, conditionReasoning: 'old', dataAmount: 5 } as ConditionalApproval,
        { location: 'UKRUB', conditionReasoning: 'other', dataAmount: 7 } as ConditionalApproval,
      ];
      const vote = new SetDizConditionApprovalDto();
      vote.value = true;
      vote.dataAmount = 100;

      addDizApprovalWithCondition(proposal, location, vote, 'Anonymised only');

      expect(addFdpgTaskAndReturnId).toHaveBeenCalledWith(proposal, FdpgTaskType.ConditionApproval);
      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, location);
      expect(proposal.locationConditionDraft).toEqual([]);
      expect(proposal.conditionalApprovals.map((approval) => approval.location)).toEqual(['UKRUB', location]);
      const stored = proposal.conditionalApprovals[1];
      expect(stored).toEqual(
        expect.objectContaining({
          location,
          isAccepted: false,
          dataAmount: 100,
          isContractSigned: false,
          conditionReasoning: 'Anonymised only',
          fdpgTaskId: 'taskId',
        }),
      );
      expect(stored.createdAt).toBeInstanceOf(Date);
      expect(proposal.uacApprovedLocations).toEqual([location]);
      expect(proposal.requestedButExcludedLocations).toEqual([]);
    });

    it('should exclude the location for a decline and store no conditional approval', () => {
      const proposal = getProposalDocument();
      proposal.numberOfRequestedLocations = 1;
      const location = 'UKL';
      const vote = new SetDizConditionApprovalDto();
      vote.value = false;

      addDizApprovalWithCondition(proposal, location, vote, 'Anonymised only');

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, location);
      expect(proposal.conditionalApprovals).toEqual([]);
      expect(proposal.uacApprovedLocations).toEqual([]);
      expect(proposal.requestedButExcludedLocations).toEqual([location]);
      expect(addFdpgTaskAndReturnId).toHaveBeenCalledWith(proposal, FdpgTaskType.UacApprovalComplete);
    });
  });

  describe('project component ids', () => {
    const ID_A = '6741f0c2a1b2c3d4e5f60711';

    it('addDizConditionApproval stores the ids with the UAC approval', () => {
      const proposal = getProposalDocument();
      const request = getRequest();
      const vote = new SetDizConditionApprovalDto();
      vote.value = true;
      vote.dataAmount = 100;
      vote.projectComponentIds = [ID_A];
      vote.projectComponentDataAmounts = [{ projectComponentId: ID_A, dataAmount: 60 }];

      addDizConditionApproval(proposal, request.user, vote);

      expect(proposal.uacApprovals[0].projectComponentIds).toEqual([ID_A]);
      expect(proposal.uacApprovals[0].projectComponentDataAmounts).toEqual([
        { projectComponentId: ID_A, dataAmount: 60 },
      ]);
    });

    it('addDizApprovalWithCondition stores the ids with the conditional approval', () => {
      const proposal = getProposalDocument();
      const vote = new SetDizConditionApprovalDto();
      vote.value = true;
      vote.dataAmount = 100;
      vote.projectComponentIds = [ID_A];
      vote.projectComponentDataAmounts = [{ projectComponentId: ID_A, dataAmount: 60 }];

      addDizApprovalWithCondition(proposal, 'UKL', vote, 'Anonymised only');

      expect(proposal.conditionalApprovals[0].projectComponentIds).toEqual([ID_A]);
      expect(proposal.conditionalApprovals[0].projectComponentDataAmounts).toEqual([
        { projectComponentId: ID_A, dataAmount: 60 },
      ]);
    });

    it.each([true, false])('addDizConditionReview keeps the ids when FDPG decides %p', (decision) => {
      const proposal = getProposalDocument();
      const request = getRequest();
      const condition = new ConditionalApproval();
      condition.location = 'UKRUB';
      condition.fdpgTaskId = 'taskId';
      condition.dataAmount = 100;
      condition.projectComponentIds = [ID_A];
      proposal.conditionalApprovals = [condition];

      addDizConditionReview(proposal, condition, decision, request.user);

      expect(condition.projectComponentIds).toEqual([ID_A]);
      expect(
        proposal.conditionalApprovals.find((approval) => approval.location === 'UKRUB').projectComponentIds,
      ).toEqual([ID_A]);
    });
  });

  describe('addDizConditionReview', () => {
    it('should add the condition review for accepting', () => {
      const proposal = getProposalDocument();
      const request = getRequest();
      const vote = true;

      const condition = new ConditionalApproval();
      condition.location = 'UKRUB';
      condition.fdpgTaskId = 'taskId';
      condition.dataAmount = 100;

      addDizConditionReview(proposal, condition, vote, request.user);

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, condition.location);
      expect(removeFdpgTask).toHaveBeenCalledWith(proposal, condition.fdpgTaskId);

      expect(condition.isAccepted).toEqual(vote);
      expect(condition.reviewedAt).toBeDefined();
      expect(condition.reviewedByOwnerId).toEqual(request.user.userId);
      expect(proposal.totalPromisedDataAmount).toEqual(100);
      expect(proposal.uacApprovedLocations).toEqual([condition.location]);
      expect(addFdpgTaskAndReturnId).toHaveBeenCalledWith(proposal, FdpgTaskType.DataAmountReached);
    });

    it('should add the condition review for declining', () => {
      const proposal = getProposalDocument();
      const request = getRequest();
      const vote = false;

      const condition = new ConditionalApproval();
      condition.location = 'UKRUB';
      condition.fdpgTaskId = 'taskId';
      condition.dataAmount = 100;

      addDizConditionReview(proposal, condition, vote, request.user);

      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, condition.location);
      expect(removeFdpgTask).toHaveBeenCalledWith(proposal, condition.fdpgTaskId);

      expect(condition.isAccepted).toEqual(vote);
      expect(condition.reviewedAt).toBeDefined();
      expect(condition.reviewedByOwnerId).toEqual(request.user.userId);
      expect(proposal.requestedButExcludedLocations).toEqual([condition.location]);
    });
  });

  // totalPromisedDataAmount adds every site's patients once. Signing appends a site's accepted conditional
  // approval to uacApprovals as well (add-contract-sign.util.ts), so that site has an entry in both arrays.
  describe('totalPromisedDataAmount counts each site once', () => {
    const reviewedAt = new Date('2026-12-01T09:00:00.000Z');
    const acceptedCondition = (location: string, dataAmount: number) =>
      ({ location, dataAmount, isAccepted: true, reviewedAt }) as any as ConditionalApproval;
    const openCondition = (location: string, dataAmount: number) =>
      ({ location, dataAmount, isAccepted: false }) as any as ConditionalApproval;
    const approval = (location: string, dataAmount: number, isContractSigned = false) =>
      ({ location, dataAmount, isContractSigned }) as any;

    const answerAsUkf = (proposal: ProposalDocument, dataAmount: number) => {
      const request = getRequest();
      request.user.miiLocation = 'UKF';
      const vote = new SetDizConditionApprovalDto();
      vote.value = true;
      vote.dataAmount = dataAmount;
      addDizConditionApproval(proposal, request.user, vote);
    };

    it('counts a signed site with an accepted condition once when another site answers', () => {
      const proposal = getProposalDocument();
      proposal.requestedData = { desiredDataAmount: 200 } as any;
      proposal.conditionalApprovals = [acceptedCondition('UKT', 100)];
      proposal.uacApprovals = [approval('UKT', 100, true)];

      answerAsUkf(proposal, 50);

      expect(proposal.totalPromisedDataAmount).toEqual(150);
      expect(addFdpgTaskAndReturnId).not.toHaveBeenCalledWith(proposal, FdpgTaskType.DataAmountReached);
    });

    it('counts a signed site with an accepted condition once when FDPG accepts another condition', () => {
      const proposal = getProposalDocument();
      proposal.conditionalApprovals = [acceptedCondition('UKT', 100)];
      proposal.uacApprovals = [approval('UKT', 100, true)];
      const condition = new ConditionalApproval();
      condition.location = 'UKF';
      condition.dataAmount = 50;

      addDizConditionReview(proposal, condition, true, getRequest().user);

      expect(proposal.totalPromisedDataAmount).toEqual(150);
    });

    it('counts a site that has only an approval', () => {
      const proposal = getProposalDocument();
      proposal.uacApprovals = [approval('UKT', 100, true)];

      answerAsUkf(proposal, 50);

      expect(proposal.totalPromisedDataAmount).toEqual(150);
    });

    it('does not count a site whose condition FDPG has not accepted yet', () => {
      const proposal = getProposalDocument();
      proposal.conditionalApprovals = [openCondition('UKT', 100)];

      answerAsUkf(proposal, 50);

      expect(proposal.totalPromisedDataAmount).toEqual(50);
    });

    it('counts a site with an accepted condition that has not signed once', () => {
      const proposal = getProposalDocument();
      proposal.conditionalApprovals = [acceptedCondition('UKT', 100)];

      answerAsUkf(proposal, 50);

      expect(proposal.totalPromisedDataAmount).toEqual(150);
    });
  });
});
