import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { mongo } from 'mongoose';
import { DataSourceStatus } from 'src/modules/data-source/enum/data-source-status.enum';
import { Role } from 'src/shared/enums/role.enum';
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
    exists: jest.fn(),
    updateOne: jest.fn(),
  };
  const formDefinitionModel = { updateMany: jest.fn() };
  const configReleaseModel = { updateMany: jest.fn() };
  const dataHolderService = { exists: jest.fn() };
  const dataSourceService = { getByExternalIdentifier: jest.fn(), findWithdrawnDates: jest.fn() };
  const keycloakService = { getUsersByRole: jest.fn() };
  const service = new DataSourceConfigService(
    model as never,
    formDefinitionModel as never,
    configReleaseModel as never,
    dataHolderService as never,
    dataSourceService as never,
    keycloakService as never,
  );

  /** A stored record; `findOne` returns it until a test says otherwise. */
  const stored = (extra: Record<string, unknown> = {}) => ({
    key: 'GEMTEX',
    shortName: 'GeMTeX',
    name: { en: 'GeMTeX cohort' },
    status: DataSourceConfigStatus.InSetup,
    ...extra,
  });

  beforeEach(() => {
    jest.resetAllMocks();
    dataHolderService.exists.mockResolvedValue(true);
    dataSourceService.findWithdrawnDates.mockResolvedValue(new Map());
    model.create.mockImplementation(async (doc) => ({ toObject: () => ({ ...doc }) }));
    model.updateOne.mockResolvedValue({ modifiedCount: 1 });
    formDefinitionModel.updateMany.mockResolvedValue({ modifiedCount: 0 });
    configReleaseModel.updateMany.mockResolvedValue({ modifiedCount: 0 });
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
      expect(dataSourceService.getByExternalIdentifier).not.toHaveBeenCalled();
    });

    describe('from a Hub record', () => {
      it('accepts the approved record of EPIC-Potsdam as the configured DIfE', async () => {
        dataSourceService.getByExternalIdentifier.mockResolvedValue({ status: DataSourceStatus.APPROVED });

        await service.create(validDto({ key: 'DIFE', hubExternalIdentifier: 'nfdi4health-9' }));

        expect(model.create).toHaveBeenCalledWith(
          expect.objectContaining({ key: 'DIFE', hubExternalIdentifier: 'nfdi4health-9' }),
        );
      });

      it('refuses an unknown record', async () => {
        dataSourceService.getByExternalIdentifier.mockResolvedValue(null);
        await expect(service.create(validDto({ hubExternalIdentifier: 'HUB-X' }))).rejects.toThrow('does not exist');
      });

      it('refuses a record that is not approved', async () => {
        dataSourceService.getByExternalIdentifier.mockResolvedValue({ status: DataSourceStatus.PENDING });
        await expect(service.create(validDto({ hubExternalIdentifier: 'HUB-1' }))).rejects.toThrow('Approve');
        expect(model.create).not.toHaveBeenCalled();
      });

      it('refuses a record withdrawn from the Hub', async () => {
        dataSourceService.getByExternalIdentifier.mockResolvedValue({
          status: DataSourceStatus.APPROVED,
          withdrawnAt: new Date(),
        });
        await expect(service.create(validDto({ hubExternalIdentifier: 'HUB-1' }))).rejects.toThrow('withdrawn');
      });
    });

    it('creates a data source by hand, without a Hub record', async () => {
      await service.create(validDto({ hubExternalIdentifier: '  ' }));
      expect(model.create).toHaveBeenCalledWith(expect.objectContaining({ hubExternalIdentifier: undefined }));
      expect(dataSourceService.getByExternalIdentifier).not.toHaveBeenCalled();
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

  describe('findAll and getByKey', () => {
    it('answers 404 when no record has the key', async () => {
      model.findOne.mockReturnValue(chain(null));
      await expect(service.getByKey('GEMTEX')).rejects.toThrow(NotFoundException);
    });

    it('adds the date the Hub record was withdrawn', async () => {
      const date = new Date('2026-12-09T00:00:00Z');
      model.find.mockReturnValue(chain([stored({ hubExternalIdentifier: 'HUB-1' }), stored({ key: 'BYHAND' })]));
      dataSourceService.findWithdrawnDates.mockResolvedValue(new Map([['HUB-1', date]]));

      const [fromHub, byHand] = await service.findAll();

      expect(dataSourceService.findWithdrawnDates).toHaveBeenCalledWith(['HUB-1']);
      expect(fromHub.hubWithdrawnAt).toEqual(date);
      expect(byHand.hubWithdrawnAt).toBeUndefined();
    });
  });

  describe('update', () => {
    beforeEach(() => model.findOne.mockReturnValue(chain(stored())));

    it('sets the given fields, trimmed, and leaves the others', async () => {
      await service.update('gemtex', { shortName: ' GeMTeX 2 ', name: { en: ' New name ' } });

      expect(model.updateOne).toHaveBeenCalledWith(
        { key: 'GEMTEX' },
        { $set: { shortName: 'GeMTeX 2', name: { de: undefined, en: 'New name' } }, $unset: {} },
      );
    });

    it('removes the description when both languages are empty', async () => {
      await service.update('GEMTEX', { description: { de: ' ', en: '' } });
      expect(model.updateOne).toHaveBeenCalledWith({ key: 'GEMTEX' }, { $set: {}, $unset: { description: 1 } });
    });

    it('refuses a blank short name or a name without text', async () => {
      await expect(service.update('GEMTEX', { shortName: ' ' })).rejects.toThrow(BadRequestException);
      await expect(service.update('GEMTEX', { name: { de: '', en: '' } })).rejects.toThrow(BadRequestException);
      expect(model.updateOne).not.toHaveBeenCalled();
    });
  });

  describe('changeKey', () => {
    beforeEach(() => {
      model.findOne.mockReturnValue(chain(stored()));
      model.exists.mockResolvedValue(null);
    });

    it('rewrites the form definitions and releases first, then the record', async () => {
      await service.changeKey('gemtex', ' gemtex_2 ');

      expect(formDefinitionModel.updateMany).toHaveBeenCalledWith(
        { dataSourceKey: 'GEMTEX' },
        { $set: { dataSourceKey: 'GEMTEX_2' } },
      );
      expect(configReleaseModel.updateMany).toHaveBeenCalledWith(
        { dataSourceKey: 'GEMTEX' },
        { $set: { dataSourceKey: 'GEMTEX_2' } },
      );
      expect(model.updateOne).toHaveBeenCalledWith(
        { key: 'GEMTEX', status: DataSourceConfigStatus.InSetup },
        { $set: { key: 'GEMTEX_2' } },
      );
      const recordWrite = model.updateOne.mock.invocationCallOrder[0];
      expect(formDefinitionModel.updateMany.mock.invocationCallOrder[0]).toBeLessThan(recordWrite);
      expect(configReleaseModel.updateMany.mock.invocationCallOrder[0]).toBeLessThan(recordWrite);
    });

    it('changes nothing when the new key is the old one', async () => {
      await service.changeKey('GEMTEX', 'gemtex');
      expect(model.updateOne).not.toHaveBeenCalled();
      expect(formDefinitionModel.updateMany).not.toHaveBeenCalled();
    });

    test.each(['MII', 'G', '1ABC'])('refuses the new key %p', async (key) => {
      await expect(service.changeKey('GEMTEX', key)).rejects.toThrow(BadRequestException);
      expect(formDefinitionModel.updateMany).not.toHaveBeenCalled();
    });

    it('accepts DIFE as the new key', async () => {
      await service.changeKey('GEMTEX', 'DIFE');
      expect(model.updateOne).toHaveBeenCalledWith(expect.anything(), { $set: { key: 'DIFE' } });
    });

    test.each([DataSourceConfigStatus.Active, DataSourceConfigStatus.Paused])(
      'refuses a data source with status %p',
      async (status) => {
        model.findOne.mockReturnValue(chain(stored({ status })));
        await expect(service.changeKey('GEMTEX', 'OTHER')).rejects.toThrow(ConflictException);
        expect(formDefinitionModel.updateMany).not.toHaveBeenCalled();
      },
    );

    it('refuses a key that another data source has', async () => {
      model.exists.mockResolvedValue({ _id: 'x' });
      await expect(service.changeKey('GEMTEX', 'OTHER')).rejects.toThrow(ConflictException);
      expect(formDefinitionModel.updateMany).not.toHaveBeenCalled();
    });

    it('answers 404 for an unknown key', async () => {
      model.findOne.mockReturnValue(chain(null));
      await expect(service.changeKey('NOPE', 'OTHER')).rejects.toThrow(NotFoundException);
    });

    it('sets the collections back when the record was switched on in between', async () => {
      model.updateOne.mockResolvedValue({ modifiedCount: 0 });

      await expect(service.changeKey('GEMTEX', 'OTHER')).rejects.toThrow(ConflictException);

      expect(formDefinitionModel.updateMany).toHaveBeenLastCalledWith(
        { dataSourceKey: 'OTHER' },
        { $set: { dataSourceKey: 'GEMTEX' } },
      );
      expect(configReleaseModel.updateMany).toHaveBeenLastCalledWith(
        { dataSourceKey: 'OTHER' },
        { $set: { dataSourceKey: 'GEMTEX' } },
      );
    });

    it('sets the collections back when the new key was taken in between', async () => {
      model.updateOne.mockRejectedValue(new mongo.MongoServerError({ code: 11000, message: 'E11000 duplicate key' }));

      await expect(service.changeKey('GEMTEX', 'OTHER')).rejects.toThrow(ConflictException);

      expect(formDefinitionModel.updateMany).toHaveBeenCalledTimes(2);
    });

    it('rewrites every collection whose schema stores dataSourceKey', () => {
      const modulesDir = join(__dirname, '..', '..');
      const schemaFiles = (dir: string): string[] =>
        readdirSync(dir).flatMap((entry) => {
          const path = join(dir, entry);
          if (statSync(path).isDirectory()) {
            return entry === '__tests__' ? [] : schemaFiles(path);
          }
          return entry.endsWith('.schema.ts') ? [path] : [];
        });

      const storing = schemaFiles(modulesDir)
        .map((path) => readFileSync(path, 'utf8'))
        .filter((source) => /\bdataSourceKey\s*[?]?:/.test(source))
        .map((source) => /collection:\s*'([^']+)'/.exec(source)?.[1]);

      expect(storing.length).toBeGreaterThan(0);
      expect(storing.every(Boolean)).toBe(true);
      expect([...service.keyHolderCollections].sort()).toEqual([...storing].sort());
    });
  });

  describe('findAccountsWithKey', () => {
    it('lists the DataSourceAdmin and DataSourceMember accounts that hold the key, each once', async () => {
      model.findOne.mockReturnValue(chain(stored()));
      keycloakService.getUsersByRole.mockImplementation(async (role: Role) =>
        role === Role.DataSourceAdmin
          ? [
              { username: 'dsadmin-gemtex', attributes: { assignedDataSources: ['gemtex;RKI_PANEL'] } },
              { username: 'dsadmin-rki', attributes: { assignedDataSources: ['RKI_PANEL'] } },
            ]
          : [
              { username: 'dsadmin-gemtex', attributes: { assignedDataSources: ['GEMTEX'] } },
              { username: 'alice', attributes: { assignedDataSources: [' GEMTEX '] } },
              { username: 'bob' },
            ],
      );

      const accounts = await service.findAccountsWithKey('gemtex');

      expect(accounts.map((account) => [account.username, account.roles])).toEqual([
        ['alice', [Role.DataSourceMember]],
        ['dsadmin-gemtex', [Role.DataSourceAdmin, Role.DataSourceMember]],
      ]);
    });
  });

  describe('setActive', () => {
    test.each([
      [DataSourceConfigStatus.InSetup, true, DataSourceConfigStatus.Active],
      [DataSourceConfigStatus.Paused, true, DataSourceConfigStatus.Active],
      [DataSourceConfigStatus.Active, false, DataSourceConfigStatus.Paused],
    ])('switches %p with active=%p to %p', async (from, active, to) => {
      model.findOne.mockReturnValue(chain(stored({ status: from })));

      await service.setActive('GEMTEX', active);

      expect(model.updateOne).toHaveBeenCalledWith({ key: 'GEMTEX' }, { $set: { status: to } });
    });

    test.each([
      [DataSourceConfigStatus.InSetup, false],
      [DataSourceConfigStatus.Active, true],
      [DataSourceConfigStatus.Paused, false],
    ])('leaves %p with active=%p as it is', async (from, active) => {
      model.findOne.mockReturnValue(chain(stored({ status: from })));

      await service.setActive('GEMTEX', active);

      expect(model.updateOne).not.toHaveBeenCalled();
    });
  });
});
