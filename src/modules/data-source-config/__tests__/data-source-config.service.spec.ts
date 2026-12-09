import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { mongo } from 'mongoose';
import { DataHolderService } from 'src/modules/data-holder/data-holder.service';
import { DataSourceConfigCreateDto } from '../dto/data-source-config.dto';
import { DataSourceConfigStatus, VariableMethod } from '../enum/data-source-config.enum';
import { DataSourceConfigService } from '../service/data-source-config.service';

const HOLDER_ID = '65a000000000000000000001';

const validDto = (overrides: Partial<DataSourceConfigCreateDto> = {}): DataSourceConfigCreateDto => ({
  key: 'GEMTEX',
  shortName: 'GeMTeX',
  name: { de: 'GeMTeX-Kohorte', en: 'GeMTeX cohort' },
  variableMethod: VariableMethod.A,
  firstDataHolderId: HOLDER_ID,
  ...overrides,
});

describe('DataSourceConfigService', () => {
  const chain = (result: unknown) => ({
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(result),
  });
  const model = {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
  };
  const dataHolderService = { exists: jest.fn() };
  const service = new DataSourceConfigService(model as never, dataHolderService as unknown as DataHolderService);

  beforeEach(() => {
    jest.resetAllMocks();
    dataHolderService.exists.mockResolvedValue(true);
    model.create.mockImplementation(async (doc) => ({ toObject: () => ({ ...doc }) }));
  });

  describe('create', () => {
    it('creates the record in setup, with the first data holder in the list', async () => {
      const result = await service.create(validDto({ key: ' gemtex ' }));
      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({
          key: 'GEMTEX',
          status: DataSourceConfigStatus.InSetup,
          firstDataHolderId: HOLDER_ID,
          dataHolderIds: [HOLDER_ID],
        }),
      );
      expect(result.key).toBe('GEMTEX');
    });

    test.each(['G', 'GEMTEX_COHORT1', '1GEMTEX', 'GEM-TEX', ''])('refuses the key %p', async (key) => {
      await expect(service.create(validDto({ key }))).rejects.toThrow(BadRequestException);
      expect(model.create).not.toHaveBeenCalled();
    });

    test.each(['MII', 'mii'])('refuses the reserved key %p', async (key) => {
      await expect(service.create(validDto({ key }))).rejects.toThrow('built into FDPG');
    });

    it('accepts DIFE as the key of the configured DIfE', async () => {
      await service.create(validDto({ key: 'dife' }));
      expect(model.create).toHaveBeenCalledWith(expect.objectContaining({ key: 'DIFE' }));
    });

    it('refuses the Health Study Hub record of MII', async () => {
      await expect(service.create(validDto({ hubExternalIdentifier: 'nfdi4health-29863' }))).rejects.toThrow(
        'record of MII',
      );
    });

    it('accepts the Hub record of EPIC-Potsdam as the configured DIfE', async () => {
      await service.create(validDto({ key: 'DIFE', hubExternalIdentifier: 'nfdi4health-9' }));
      expect(model.create).toHaveBeenCalledWith(
        expect.objectContaining({ key: 'DIFE', hubExternalIdentifier: 'nfdi4health-9' }),
      );
    });

    it('refuses a record without a name in either language', async () => {
      await expect(service.create(validDto({ name: { de: ' ', en: '' } }))).rejects.toThrow(BadRequestException);
    });

    it('refuses a blank short name', async () => {
      await expect(service.create(validDto({ shortName: '  ' }))).rejects.toThrow(BadRequestException);
    });

    it('refuses a first data holder that is not in the list', async () => {
      dataHolderService.exists.mockResolvedValue(false);
      await expect(service.create(validDto())).rejects.toThrow('not in the list of data holders');
    });

    it('answers 409 when the key or the Hub record is taken', async () => {
      model.create.mockRejectedValue(new mongo.MongoServerError({ code: 11000, message: 'E11000 duplicate key' }));
      await expect(service.create(validDto())).rejects.toThrow(ConflictException);
    });
  });

  describe('findForKeys', () => {
    it('keeps the order of the keys and gives a key without a record only its key', async () => {
      model.find.mockReturnValue(chain([{ key: 'RKI_PANEL', shortName: 'RKI Panel' }]));
      await expect(service.findForKeys(['gemtex', 'RKI_PANEL', 'GEMTEX'])).resolves.toEqual([
        { key: 'GEMTEX' },
        expect.objectContaining({ key: 'RKI_PANEL', shortName: 'RKI Panel' }),
      ]);
      expect(model.find).toHaveBeenCalledWith({ key: { $in: ['GEMTEX', 'RKI_PANEL'] } });
    });
  });

  describe('getByKey', () => {
    it('answers 404 when no record has the key', async () => {
      model.findOne.mockReturnValue(chain(null));
      await expect(service.getByKey('GEMTEX')).rejects.toThrow(NotFoundException);
    });
  });
});
