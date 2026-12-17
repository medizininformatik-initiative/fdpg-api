import { DeclineReason } from '../../schema/sub-schema/decline-reason.schema';
import { UacApproval } from '../../schema/sub-schema/uac-approval.schema';
import { revertLocationVote } from '../revert-location-vote.util';
import { ProposalUploadService } from '../../services/proposal-upload.service';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { ProposalDocument } from '../../schema/proposal.schema';
import { clearLocationsVotes } from '../location-flow.util';
import { ConditionalApproval } from '../../schema/sub-schema/conditional-approval.schema';
import { FdpgTaskType } from '../../enums/fdpg-task-type.enum';
import { removeFdpgTask, removeFdpgTaskByType } from '../add-fdpg-task.util';

jest.mock('../location-flow.util', () => ({
  clearLocationsVotes: jest.fn(),
}));

jest.mock('../add-fdpg-task.util', () => ({
  removeFdpgTaskByType: jest.fn(),
  removeFdpgTask: jest.fn(),
}));

const proposalUploadServiceMock = {
  deleteUpload: jest.fn(),
} as any as ProposalUploadService;

describe('revertLocationVoteUtil', () => {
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
      roles: [Role.FdpgMember],
      singleKnownRole: Role.FdpgMember,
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
    uacApprovedLocations: [],
    uacApprovals: [],
    declineReasons: [],
  };
  const getProposalDocument = () => {
    const proposalDocument = {
      ...JSON.parse(JSON.stringify(proposalContent)),
    };
    return proposalDocument as any as ProposalDocument;
  };

  describe('handleLocationVote', () => {
    it('should delete the declineReason object', async () => {
      const declineReason = new DeclineReason();
      declineReason.location = 'UKRUB';
      const proposal = getProposalDocument();
      proposal.declineReasons = [declineReason];
      proposal.openDizChecks = [];
      const request = getRequest();

      expect(proposal.declineReasons).toEqual([declineReason]);
      await revertLocationVote(proposal, declineReason.location, request.user, proposalUploadServiceMock);

      expect(proposal.declineReasons).not.toEqual([declineReason]);
      expect(proposal.declineReasons.length).toEqual(0);
      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, declineReason.location);
      expect(proposal.openDizChecks).toEqual([declineReason.location]);
    });

    it('should delete the uac approval object', async () => {
      const uacApproval = new UacApproval();
      uacApproval.location = 'UKRUB';
      const proposal = getProposalDocument();
      proposal.uacApprovals = [uacApproval];
      proposal.openDizChecks = [];

      const request = getRequest();

      expect(proposal.uacApprovals).toEqual([uacApproval]);
      await revertLocationVote(proposal, uacApproval.location, request.user, proposalUploadServiceMock);
      expect(proposal.uacApprovals.length).toEqual(0);
      expect(proposal.uacApprovals).not.toEqual([uacApproval]);
      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, uacApproval.location);
      expect(proposal.openDizChecks).toEqual([uacApproval.location]);
    });

    it('should remove Fdpg Task with type UacApprovalComplete', async () => {
      const approval = new UacApproval();
      approval.location = 'UKRUB';
      const condition = new ConditionalApproval();
      condition.location = 'UKRUB';
      const proposal = getProposalDocument();
      proposal.uacApprovedLocations = ['UKRUB'];
      proposal.conditionalApprovals = [condition];
      proposal.uacApprovals = [approval];
      proposal.openDizChecks = [];
      proposal.requestedButExcludedLocations = ['UMG', 'UKL'];

      const request = getRequest();

      expect(proposal.uacApprovals).toEqual([approval]);
      await revertLocationVote(proposal, approval.location, request.user, proposalUploadServiceMock);
      expect(removeFdpgTaskByType).toHaveBeenCalledWith(proposal, FdpgTaskType.UacApprovalComplete);
      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, condition.location);
      expect(proposal.openDizChecks).toEqual([condition.location]);
    });

    describe('data volume after the revert (QA round 1, finding B4)', () => {
      // The location lookup is not mocked: the revert is called by an FDPG member, as in the real flow
      const approvalOf = (location: string, dataAmount: number) =>
        ({ location, dataAmount, isContractSigned: false }) as UacApproval;
      const acceptedConditionOf = (location: string, dataAmount: number) =>
        ({ location, dataAmount, isAccepted: true, reviewedAt: new Date() }) as ConditionalApproval;

      it('subtracts a plain approval and keeps the "data amount reached" task while the rest still reaches it', async () => {
        const proposal = getProposalDocument();
        proposal.uacApprovals = [approvalOf('UKRUB', 30), approvalOf('UKT', 40)];
        proposal.conditionalApprovals = [];
        proposal.totalPromisedDataAmount = 70;
        proposal.requestedData.desiredDataAmount = 40;
        proposal.openDizChecks = [];

        await revertLocationVote(proposal, 'UKRUB', getRequest().user, proposalUploadServiceMock);

        expect(proposal.totalPromisedDataAmount).toBe(40);
        expect(removeFdpgTaskByType).not.toHaveBeenCalledWith(proposal, FdpgTaskType.DataAmountReached);
      });

      it('removes the "data amount reached" task when the rest no longer reaches it', async () => {
        const proposal = getProposalDocument();
        proposal.uacApprovals = [approvalOf('UKRUB', 30), approvalOf('UKT', 40)];
        proposal.conditionalApprovals = [];
        proposal.totalPromisedDataAmount = 70;
        proposal.requestedData.desiredDataAmount = 50;
        proposal.openDizChecks = [];

        await revertLocationVote(proposal, 'UKRUB', getRequest().user, proposalUploadServiceMock);

        expect(proposal.totalPromisedDataAmount).toBe(40);
        expect(removeFdpgTaskByType).toHaveBeenCalledWith(proposal, FdpgTaskType.DataAmountReached);
      });

      it('subtracts an accepted condition', async () => {
        const proposal = getProposalDocument();
        proposal.uacApprovals = [approvalOf('UKT', 40)];
        proposal.conditionalApprovals = [acceptedConditionOf('UKRUB', 30)];
        proposal.totalPromisedDataAmount = 70;
        proposal.openDizChecks = [];

        await revertLocationVote(proposal, 'UKRUB', getRequest().user, proposalUploadServiceMock);

        expect(proposal.totalPromisedDataAmount).toBe(40);
      });

      it('keeps the other locations as counted: a condition FDPG has not accepted adds nothing', async () => {
        const proposal = getProposalDocument();
        proposal.uacApprovals = [approvalOf('UKRUB', 30), approvalOf('UKT', 40)];
        proposal.conditionalApprovals = [{ location: 'UKL', dataAmount: 50 } as ConditionalApproval];
        proposal.totalPromisedDataAmount = 70;
        proposal.openDizChecks = [];

        await revertLocationVote(proposal, 'UKT', getRequest().user, proposalUploadServiceMock);

        expect(proposal.totalPromisedDataAmount).toBe(30);
      });

      it('gives 0 when no answer is left', async () => {
        const proposal = getProposalDocument();
        proposal.uacApprovals = [approvalOf('UKRUB', 30)];
        proposal.totalPromisedDataAmount = 30;
        proposal.openDizChecks = [];

        await revertLocationVote(proposal, 'UKRUB', getRequest().user, proposalUploadServiceMock);

        expect(proposal.totalPromisedDataAmount).toBe(0);
      });
    });

    it('should delete conditional approval object and fdpg task', async () => {
      const condition = new ConditionalApproval();
      condition.location = 'UKRUB';
      condition.fdpgTaskId = 'string';
      condition.dataAmount = 10;
      const proposal = getProposalDocument();
      proposal.conditionalApprovals = [condition];
      proposal.totalPromisedDataAmount = condition.dataAmount + 1;
      proposal.requestedData.desiredDataAmount = 12;
      proposal.openDizChecks = [];

      const request = getRequest();

      await revertLocationVote(proposal, condition.location, request.user, proposalUploadServiceMock);
      expect(removeFdpgTask).toHaveBeenCalledWith(proposal, condition.fdpgTaskId);
      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, condition.location);
      expect(proposal.openDizChecks).toEqual([condition.location]);
    });

    it('should remove the ticked project components together with the answers of the location', async () => {
      const ticked = ['6741f0c2a1b2c3d4e5f60711'];
      const otherTicked = ['6741f0c2a1b2c3d4e5f60712'];
      const proposal = getProposalDocument();
      proposal.conditionalApprovals = [
        { location: 'UKRUB', projectComponentIds: ticked } as ConditionalApproval,
        { location: 'UKT', projectComponentIds: otherTicked } as ConditionalApproval,
      ];
      proposal.uacApprovals = [{ location: 'UKRUB', projectComponentIds: ticked } as UacApproval];
      proposal.openDizChecks = [];

      await revertLocationVote(proposal, 'UKRUB', getRequest().user, proposalUploadServiceMock);

      expect(proposal.conditionalApprovals).toEqual([{ location: 'UKT', projectComponentIds: otherTicked }]);
      expect(proposal.uacApprovals).toEqual([]);
    });

    it('should delete the upload blob', async () => {
      const condition = new ConditionalApproval();
      condition.location = 'UKRUB';
      condition.uploadId = 'uploadId';
      const proposal = getProposalDocument();
      proposal.conditionalApprovals = [condition];
      proposal.openDizChecks = [];
      const request = getRequest();

      await revertLocationVote(proposal, condition.location, request.user, proposalUploadServiceMock);
      expect(proposalUploadServiceMock.deleteUpload).toHaveBeenCalledTimes(1);
      expect(proposalUploadServiceMock.deleteUpload).toHaveBeenCalledWith(proposal, condition.uploadId, request.user);
      expect(clearLocationsVotes).toHaveBeenCalledWith(proposal, condition.location);
      expect(proposal.openDizChecks).toEqual([condition.location]);
    });
  });
});
