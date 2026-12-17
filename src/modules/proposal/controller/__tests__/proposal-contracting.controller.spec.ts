import { Test } from '@nestjs/testing';
import { HttpStatus, PipeTransform, RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA, PIPES_METADATA } from '@nestjs/common/constants';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { SetLocationProjectComponentsDto } from '../../dto/set-location-project-components.dto';
import { MarkAsDoneDto } from 'src/modules/comment/dto/mark-as-done.dto';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { SetDizApprovalDto } from '../../dto/set-diz-approval.dto';
import { SetUacApprovalDto } from '../../dto/set-uac-approval.dto';
import { RevertLocationVoteDto } from '../../dto/revert-location-vote.dto';
import { SignContractDto } from '../../dto/sign-contract.dto';
import { SetDizConditionApprovalDto } from '../../dto/set-diz-condition-approval.dto';
import { ProposalContractingController } from '../proposal-contracting.controller';
import { ProposalContractingService } from '../../services/proposal-contracting.service';

describe('ProposalContractingController', () => {
  let proposalContractingController: ProposalContractingController;
  let proposalContractingService: ProposalContractingService;

  const request = {
    user: {
      userId: 'string',
      firstName: 'string',
      lastName: 'string',
      fullName: 'string',
      email: 'string',
      username: 'string',
      email_verified: true,
      roles: [Role.Researcher],
      singleKnownRole: Role.Researcher,
      isFromLocation: false,
      isKnownLocation: false,
    },
  } as FdpgRequest;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ProposalContractingController],
    })
      .useMocker((token) => {
        if (typeof token === 'function') {
          return Object.fromEntries(
            Object.getOwnPropertyNames(token.prototype)
              .filter((key) => key !== 'constructor')
              .map((key) => [key, jest.fn()]),
          );
        }
      })
      .compile();

    proposalContractingService = moduleRef.get<ProposalContractingService>(ProposalContractingService);
    proposalContractingController = moduleRef.get<ProposalContractingController>(ProposalContractingController);
  });

  describe('setDizVote', () => {
    it('should set the diz vote', async () => {
      const params = {
        id: 'mongoId',
      };
      const input = new SetDizApprovalDto();
      jest.spyOn(proposalContractingService, 'setDizApproval');

      await proposalContractingController.setDizVote(params, input, request);
      expect(proposalContractingService.setDizApproval).toHaveBeenCalledWith(params.id, input, request.user);
    });
  });

  describe('dizConditionApproval', () => {
    it('should pass the id, the answer and the user to the service', async () => {
      const params = {
        id: 'mongoId',
      };
      const input = new SetDizConditionApprovalDto();
      jest.spyOn(proposalContractingService, 'dizConditionApproval');

      await proposalContractingController.dizConditionApproval(params, input, request);
      expect(proposalContractingService.dizConditionApproval).toHaveBeenCalledWith(params.id, input, request.user);
    });
  });

  describe('dizConditionApproval body', () => {
    const validateBody = (body: unknown) =>
      (
        Reflect.getMetadata(
          PIPES_METADATA,
          ProposalContractingController.prototype.dizConditionApproval,
        )[0] as PipeTransform
      ).transform(body, { type: 'body', metatype: SetDizConditionApprovalDto, data: undefined });
    const ID = '6741f0c2a1b2c3d4e5f60711';

    it('keeps the components with their numbers', async () => {
      const result = await validateBody({
        value: true,
        dataAmount: 100,
        projectComponentDataAmounts: [{ projectComponentId: ID, dataAmount: 60 }],
      });

      expect(result.projectComponentDataAmounts).toEqual([{ projectComponentId: ID, dataAmount: 60 }]);
    });

    it.each([0, 1.5, '60'])('refuses the component number %p', async (dataAmount) => {
      await expect(
        validateBody({
          value: true,
          dataAmount: 100,
          projectComponentDataAmounts: [{ projectComponentId: ID, dataAmount }],
        }),
      ).rejects.toThrow(ValidationException);
    });

    it('ignores the components of a decline', async () => {
      await expect(
        validateBody({ value: false, declineReason: 'No', projectComponentDataAmounts: [{ projectComponentId: 'x' }] }),
      ).resolves.toBeDefined();
    });
  });

  describe('setLocationProjectComponents', () => {
    const handler = ProposalContractingController.prototype.setLocationProjectComponents;
    const validateBody = (body: unknown) =>
      (Reflect.getMetadata(PIPES_METADATA, handler)[0] as PipeTransform).transform(body, {
        type: 'body',
        metatype: SetLocationProjectComponentsDto,
        data: undefined,
      });
    const ID = '6741f0c2a1b2c3d4e5f60711';

    it('is PUT :id/location-project-components for DIZ members only and answers 204', () => {
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(':id/location-project-components');
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.PUT);
      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([Role.DizMember]);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(HttpStatus.NO_CONTENT);
    });

    it('should pass the id, the components and the user to the service', async () => {
      const params = { id: 'mongoId' };
      const input = { projectComponentDataAmounts: [{ projectComponentId: ID, dataAmount: 5 }] };
      jest.spyOn(proposalContractingService, 'setLocationProjectComponents');

      await proposalContractingController.setLocationProjectComponents(params, input, request);

      expect(proposalContractingService.setLocationProjectComponents).toHaveBeenCalledWith(
        params.id,
        input,
        request.user,
      );
    });

    it('accepts a valid body and an empty list', async () => {
      await expect(
        validateBody({ projectComponentDataAmounts: [{ projectComponentId: ID, dataAmount: 5 }] }),
      ).resolves.toEqual({ projectComponentDataAmounts: [{ projectComponentId: ID, dataAmount: 5 }] });
      await expect(validateBody({ projectComponentDataAmounts: [] })).resolves.toBeDefined();
    });

    it.each([
      ['no list', {}],
      ['a list that is not an array', { projectComponentDataAmounts: 'x' }],
      ['an id that is not a Mongo id', { projectComponentDataAmounts: [{ projectComponentId: 'x', dataAmount: 5 }] }],
      ['number 0', { projectComponentDataAmounts: [{ projectComponentId: ID, dataAmount: 0 }] }],
      ['a fraction', { projectComponentDataAmounts: [{ projectComponentId: ID, dataAmount: 1.5 }] }],
      ['no number', { projectComponentDataAmounts: [{ projectComponentId: ID }] }],
      [
        'more than 30 entries',
        { projectComponentDataAmounts: Array.from({ length: 31 }, () => ({ projectComponentId: ID, dataAmount: 1 })) },
      ],
    ])('refuses %s', async (_label, body) => {
      await expect(validateBody(body)).rejects.toThrow(ValidationException);
    });
  });

  describe('setUacVote', () => {
    it('should set the uac vote', async () => {
      const params = {
        id: 'mongoId',
      };
      const input = new SetUacApprovalDto();
      const file: Express.Multer.File = { filename: 'test' } as Express.Multer.File;
      jest.spyOn(proposalContractingService, 'setUacApproval');

      await proposalContractingController.setUacVote(params, file, input, request);
      expect(proposalContractingService.setUacApproval).toHaveBeenCalledWith(params.id, input, file, request.user);
    });
  });

  describe('revertLocationVote', () => {
    it('should revert the location vote', async () => {
      const params = {
        id: 'mongoId',
      };
      const input = new RevertLocationVoteDto();
      jest.spyOn(proposalContractingService, 'revertLocationVote');

      await proposalContractingController.revertLocationVote(params, input, request);
      expect(proposalContractingService.revertLocationVote).toHaveBeenCalledWith(
        params.id,
        input.location,
        request.user,
      );
    });
  });

  describe('signContract', () => {
    it('should set the contract sign', async () => {
      const params = {
        id: 'mongoId',
      };
      const input = new SignContractDto();
      const file: Express.Multer.File = { filename: 'test' } as Express.Multer.File;
      jest.spyOn(proposalContractingService, 'signContract');

      await proposalContractingController.signContract(params, file, input, request);
      expect(proposalContractingService.signContract).toHaveBeenCalledWith(params.id, input, file, request.user);
    });
  });

  describe('markConditionAsAccepted', () => {
    it('should set the decision of contract condition', async () => {
      const params = {
        mainId: 'mainId-mongoId',
        subId: 'subId-mongoId',
      };
      const input = new MarkAsDoneDto();
      jest.spyOn(proposalContractingService, 'markUacConditionAsAccepted');

      await proposalContractingController.markConditionAsAccepted(params, input, request);
      expect(proposalContractingService.markUacConditionAsAccepted).toHaveBeenCalledWith(
        params.mainId,
        params.subId,
        input.value,
        request.user,
      );
    });
  });
});
