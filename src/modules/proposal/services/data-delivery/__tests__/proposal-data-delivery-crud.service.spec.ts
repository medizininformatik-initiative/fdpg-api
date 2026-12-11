import { Test, TestingModule } from '@nestjs/testing';
import { ProposalDataDeliveryCrudService } from '../proposal-data-delivery-crud.service';
import { ProposalCrudService } from '../../proposal-crud.service';
import { getModelToken } from '@nestjs/mongoose';
import { Proposal } from '../../../schema/proposal.schema';
import { ProposalDataDeliveryMappingService } from '../proposal-data-delivery-mapping.service';
import { BadRequestException, ForbiddenException, NotFoundException, Logger } from '@nestjs/common';
import { DeliveryAcceptance } from '../../../enums/data-delivery.enum';
import { DeliveryInfoStatus } from '../../../enums/delivery-info-status.enum';
import { ProposalStatus } from '../../../enums/proposal-status.enum';

describe('ProposalDataDeliveryCrudService', () => {
  let service: ProposalDataDeliveryCrudService;
  let proposalCrudService: ProposalCrudService;
  let mappingService: ProposalDataDeliveryMappingService;
  let proposalModel: any;

  const mockUser = { userId: 'user-1', roles: [] } as any;
  const mockProposalId = 'prop-1';

  // Mock Document structure including .save()
  const createMockProposalDoc = (data: any = {}) => ({
    ...data,
    save: jest.fn().mockResolvedValue({ ...data, ...data.dataDelivery }), // Return self/modified
  });

  beforeEach(async () => {
    // Mock the Mongoose Model
    const mockModel = {
      findOneAndUpdate: jest.fn(),
      find: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProposalDataDeliveryCrudService,
        {
          provide: ProposalCrudService,
          useValue: {
            findDocument: jest.fn(),
          },
        },
        {
          provide: ProposalDataDeliveryMappingService,
          useValue: {
            mergeDeliveryInfos: jest.fn(),
          },
        },
        {
          provide: getModelToken(Proposal.name),
          useValue: mockModel,
        },
      ],
    }).compile();

    service = module.get<ProposalDataDeliveryCrudService>(ProposalDataDeliveryCrudService);
    proposalCrudService = module.get<ProposalCrudService>(ProposalCrudService);
    mappingService = module.get<ProposalDataDeliveryMappingService>(ProposalDataDeliveryMappingService);
    proposalModel = module.get(getModelToken(Proposal.name));

    // Silence logger
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});

    jest.clearAllMocks();
  });

  describe('getDataDelivery', () => {
    it('should return dataDelivery if present', async () => {
      const mockDelivery = { acceptance: DeliveryAcceptance.ACCEPTED };
      const mockDoc = { dataDelivery: mockDelivery };

      (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

      const result = await service.getDataDelivery(mockProposalId, mockUser);
      expect(result).toBe(mockDelivery);
      expect(proposalCrudService.findDocument).toHaveBeenCalledWith(
        mockProposalId,
        mockUser,
        { dataDelivery: 1, history: 1 },
        false,
      );
    });

    it('should return null if dataDelivery is missing', async () => {
      const mockDoc = { dataDelivery: undefined };
      (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

      const result = await service.getDataDelivery(mockProposalId, mockUser);
      expect(result).toBeNull();
    });
  });

  describe('createDataDelivery', () => {
    it('should throw BadRequestException if already exists', async () => {
      const mockDoc = createMockProposalDoc({ status: ProposalStatus.ExpectDataDelivery, dataDelivery: {} });
      (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

      await expect(
        service.createDataDelivery(mockProposalId, 'dms-1', DeliveryAcceptance.ACCEPTED, mockUser),
      ).rejects.toThrow(BadRequestException);
    });

    it('should create new dataDelivery and save', async () => {
      const mockDoc = createMockProposalDoc({ status: ProposalStatus.ExpectDataDelivery, dataDelivery: undefined });
      (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

      await service.createDataDelivery(mockProposalId, 'dms-1', DeliveryAcceptance.ACCEPTED, mockUser);

      expect(mockDoc.dataDelivery).toBeDefined();
      expect(mockDoc.dataDelivery.dataManagementSite).toBe('dms-1');
      expect(mockDoc.dataDelivery.deliveryInfos).toEqual([]);
      expect(mockDoc.save).toHaveBeenCalled();
      expect(proposalCrudService.findDocument).toHaveBeenCalledWith(
        mockProposalId,
        mockUser,
        { dataDelivery: 1, history: 1, status: 1, statusBeforeFinish: 1 },
        true,
      );
    });

    it.each([ProposalStatus.Draft, ProposalStatus.LocationCheck, ProposalStatus.Contracting])(
      'should refuse a project in %s, which has not reached data delivery',
      async (status) => {
        const mockDoc = createMockProposalDoc({ status, dataDelivery: undefined });
        (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

        await expect(
          service.createDataDelivery(mockProposalId, 'dms-1', DeliveryAcceptance.PENDING, mockUser),
        ).rejects.toThrow(new BadRequestException(`A project in status ${status} cannot get a data delivery.`));
        expect(mockDoc.dataDelivery).toBeUndefined();
        expect(mockDoc.save).not.toHaveBeenCalled();
      },
    );

    it.each([ProposalStatus.FinishedProject, ProposalStatus.ReadyToArchive, ProposalStatus.Archived])(
      'should refuse a project in %s that was finished from CONTRACTING',
      async (status) => {
        const mockDoc = createMockProposalDoc({
          status,
          statusBeforeFinish: ProposalStatus.Contracting,
          dataDelivery: undefined,
        });
        (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

        await expect(
          service.createDataDelivery(mockProposalId, 'dms-1', DeliveryAcceptance.PENDING, mockUser),
        ).rejects.toThrow(
          new BadRequestException('A project finished before data delivery cannot get a data delivery.'),
        );
        expect(mockDoc.dataDelivery).toBeUndefined();
        expect(mockDoc.save).not.toHaveBeenCalled();
      },
    );

    it.each([ProposalStatus.ExpectDataDelivery, ProposalStatus.DataResearch, undefined])(
      'should create the data delivery for a project finished from %p',
      async (statusBeforeFinish) => {
        const mockDoc = createMockProposalDoc({
          status: ProposalStatus.FinishedProject,
          statusBeforeFinish,
          dataDelivery: undefined,
        });
        (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

        await service.createDataDelivery(mockProposalId, 'dms-1', DeliveryAcceptance.PENDING, mockUser);

        expect(mockDoc.dataDelivery.dataManagementSite).toBe('dms-1');
        expect(mockDoc.save).toHaveBeenCalled();
      },
    );

    // An API version without statusBeforeFinish can return a project to DATA_RESEARCH and leave the value behind.
    it.each([ProposalStatus.ExpectDataDelivery, ProposalStatus.DataResearch, ProposalStatus.DataCorrupt])(
      'should create the data delivery in %s although a stale value says finished from CONTRACTING',
      async (status) => {
        const mockDoc = createMockProposalDoc({
          status,
          statusBeforeFinish: ProposalStatus.Contracting,
          dataDelivery: undefined,
        });
        (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

        await service.createDataDelivery(mockProposalId, 'dms-1', DeliveryAcceptance.PENDING, mockUser);

        expect(mockDoc.dataDelivery.dataManagementSite).toBe('dms-1');
        expect(mockDoc.save).toHaveBeenCalled();
      },
    );
  });

  describe('updateDataDelivery', () => {
    const updateDto = {
      dataManagementSite: 'dms-new',
      acceptance: DeliveryAcceptance.DENIED,
      deliveryInfos: [],
    };

    it('should throw NotFoundException if dataDelivery does not exist', async () => {
      const mockDoc = createMockProposalDoc({ dataDelivery: undefined });
      (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

      await expect(service.updateDataDelivery(mockProposalId, updateDto, mockUser)).rejects.toThrow(NotFoundException);
    });

    it('should update fields and save', async () => {
      const storedDeliveryInfos = [{ _id: 'd1', fhirTaskId: 'task-1' }];
      const existingDelivery = { createdAt: new Date('2023-01-01'), deliveryInfos: storedDeliveryInfos };
      const mockDoc = createMockProposalDoc({ dataDelivery: existingDelivery });

      (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);
      (mappingService.mergeDeliveryInfos as jest.Mock).mockReturnValue(['mapped-info']);

      await service.updateDataDelivery(mockProposalId, updateDto, mockUser);

      expect(mappingService.mergeDeliveryInfos).toHaveBeenCalledWith(storedDeliveryInfos, updateDto.deliveryInfos);
      expect(mockDoc.dataDelivery.dataManagementSite).toBe('dms-new');
      expect(mockDoc.dataDelivery.deliveryInfos).toEqual(['mapped-info']);
      // Should preserve existing createdAt
      expect(mockDoc.dataDelivery.createdAt).toEqual(existingDelivery.createdAt);
      expect(mockDoc.save).toHaveBeenCalled();
    });
  });

  describe('updateDeliveryInfo', () => {
    const mockDeliveryInfo = { _id: 'd1', status: 'PENDING' } as any;

    it('should update using findOneAndUpdate and return doc', async () => {
      const mockUpdatedDoc = { _id: mockProposalId };

      // Mock chain: findOneAndUpdate({...}).exec() -> result
      proposalModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue(mockUpdatedDoc),
      });

      const result = await service.updateDeliveryInfo(mockProposalId, mockDeliveryInfo);

      expect(proposalModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: mockProposalId, 'dataDelivery.deliveryInfos._id': mockDeliveryInfo._id },
        {
          $set: {
            'dataDelivery.deliveryInfos.$': mockDeliveryInfo,
            'dataDelivery.updatedAt': expect.any(Date),
          },
        },
        { new: true, runValidators: true },
      );
      expect(result).toBe(mockUpdatedDoc);
    });

    it('should also bump the project updatedAt only when touchProject is true', async () => {
      proposalModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue({ _id: mockProposalId }),
      });

      await service.updateDeliveryInfo(mockProposalId, mockDeliveryInfo, true);
      expect(proposalModel.findOneAndUpdate.mock.calls[0][1].$set).toHaveProperty('updatedAt', expect.any(Date));

      proposalModel.findOneAndUpdate.mockClear();
      await service.updateDeliveryInfo(mockProposalId, mockDeliveryInfo, false);
      expect(proposalModel.findOneAndUpdate.mock.calls[0][1].$set).not.toHaveProperty('updatedAt');
    });

    it('should throw ForbiddenException if doc not found', async () => {
      proposalModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      await expect(service.updateDeliveryInfo(mockProposalId, mockDeliveryInfo)).rejects.toThrow(ForbiddenException);
    });
  });

  describe('findDeliveryInfoByProposalId / findDeliveryInfoInProposal', () => {
    it('should find nested delivery info', async () => {
      const mockInfo = { _id: 'd1' };
      const mockDoc = {
        dataDelivery: {
          deliveryInfos: [mockInfo, { _id: 'd2' }],
        },
      };

      (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

      const result = await service.findDeliveryInfoByProposalId(mockProposalId, 'd1', mockUser);

      expect(result).toEqual(mockInfo);
    });

    it('should return null if delivery info not found', async () => {
      const mockDoc = { dataDelivery: { deliveryInfos: [] } };
      (proposalCrudService.findDocument as jest.Mock).mockResolvedValue(mockDoc);

      const result = await service.findDeliveryInfoByProposalId(mockProposalId, 'd99', mockUser);

      expect(result).toBeNull();
    });
  });

  describe('getProposalsWithDeliveriesByStatus', () => {
    it('should return list of proposals', async () => {
      const mockList = [{ _id: 'p1' }];
      proposalModel.find.mockResolvedValue(mockList);

      const result = await service.getProposalsWithDeliveriesByStatus(DeliveryInfoStatus.PENDING);

      expect(proposalModel.find).toHaveBeenCalledWith({
        'dataDelivery.deliveryInfos': {
          $elemMatch: { status: DeliveryInfoStatus.PENDING },
        },
      });
      expect(result).toBe(mockList);
    });
  });

  describe('createDeliveryInfo', () => {
    const newInfo = { _id: 'new-1', status: 'PENDING' } as any;

    it('should push new info via findOneAndUpdate', async () => {
      const mockUpdatedDoc = { _id: mockProposalId };
      proposalModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue(mockUpdatedDoc),
      });

      const result = await service.createDeliveryInfo(mockProposalId, newInfo);

      expect(proposalModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: mockProposalId },
        {
          $push: { 'dataDelivery.deliveryInfos': newInfo },
          $set: { 'dataDelivery.updatedAt': expect.any(Date) },
        },
        { new: true, runValidators: true },
      );
      expect(result).toBe(mockUpdatedDoc);
    });

    it('should throw ForbiddenException if doc not found', async () => {
      proposalModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockResolvedValue(null),
      });

      await expect(service.createDeliveryInfo(mockProposalId, newInfo)).rejects.toThrow(ForbiddenException);
    });
  });
});
