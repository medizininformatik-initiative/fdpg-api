import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { mongo } from 'mongoose';
import { DataSourceStatus } from 'src/modules/data-source/enum/data-source-status.enum';
import { Role } from 'src/shared/enums/role.enum';
import { DataSourceConfigCreateDto } from '../dto/data-source-config.dto';
import { ConfigReleaseKind } from 'src/modules/config-release/enum/config-release.enum';
import {
  DataSourceChangeAction,
  DataSourceConfigStatus,
  ReadinessItem,
  ReadinessState,
  VariableMethod,
  WithdrawnChoice,
} from '../enum/data-source-config.enum';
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
  const formDefinitionModel = { updateMany: jest.fn(), aggregate: jest.fn(), exists: jest.fn() };
  const configReleaseModel = { updateMany: jest.fn(), find: jest.fn(), exists: jest.fn() };
  const waveFileModel = { updateMany: jest.fn(), exists: jest.fn() };
  const configTemplateModel = { updateMany: jest.fn(), exists: jest.fn() };
  const variableGuidanceModel = { updateMany: jest.fn(), exists: jest.fn() };
  const textImageModel = { updateMany: jest.fn(), exists: jest.fn() };
  const dataHolderService = { exists: jest.fn(), findNames: jest.fn() };
  const dataSourceService = {
    getByExternalIdentifier: jest.fn(),
    findWithdrawnDates: jest.fn(),
    findDetailsForResearchers: jest.fn(),
  };
  const keycloakService = { getUsersByRole: jest.fn() };
  const service = new DataSourceConfigService(
    model as never,
    formDefinitionModel as never,
    configReleaseModel as never,
    waveFileModel as never,
    configTemplateModel as never,
    variableGuidanceModel as never,
    textImageModel as never,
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
    dataHolderService.findNames.mockImplementation(
      async (ids: string[]) => new Map(ids.map((id) => [id, { en: `holder ${id.slice(-1)}` }])),
    );
    dataSourceService.findWithdrawnDates.mockResolvedValue(new Map());
    model.create.mockImplementation(async (doc) => ({ toObject: () => ({ ...doc }) }));
    model.updateOne.mockResolvedValue({ modifiedCount: 1 });
    formDefinitionModel.updateMany.mockResolvedValue({ modifiedCount: 0 });
    configReleaseModel.updateMany.mockResolvedValue({ modifiedCount: 0 });
    waveFileModel.updateMany.mockResolvedValue({ modifiedCount: 0 });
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

      it('keeps every data holder chosen at approval, the first one first, and logs each (S1)', async () => {
        const second = '65a000000000000000000002';
        const third = '65a000000000000000000003';
        dataSourceService.getByExternalIdentifier.mockResolvedValue({
          status: DataSourceStatus.APPROVED,
          dataHolderIds: [second, HOLDER_ID, third],
        });

        await service.create(validDto({ hubExternalIdentifier: 'HUB-1' }), {
          userId: 'u-1',
          fullName: 'Ada Admin',
          username: 'ada',
          singleKnownRole: Role.Admin,
        });

        const created = model.create.mock.calls[0][0];
        expect(created.firstDataHolderId).toBe(HOLDER_ID);
        expect(created.dataHolderIds).toEqual([HOLDER_ID, second, third]);
        expect(created.changes.map((change) => [change.action, change.dataHolderId, change.byName])).toEqual([
          [DataSourceChangeAction.First, HOLDER_ID, 'Ada Admin'],
          [DataSourceChangeAction.Added, second, 'Ada Admin'],
          [DataSourceChangeAction.Added, third, 'Ada Admin'],
        ]);
      });

      it('leaves out a data holder chosen at approval that is no longer in the list (S1)', async () => {
        const gone = '65a0000000000000000000ff';
        dataSourceService.getByExternalIdentifier.mockResolvedValue({
          status: DataSourceStatus.APPROVED,
          dataHolderIds: [HOLDER_ID, gone],
        });
        dataHolderService.findNames.mockResolvedValue(new Map([[HOLDER_ID, { en: 'First' }]]));

        await service.create(validDto({ hubExternalIdentifier: 'HUB-1' }));

        expect(model.create.mock.calls[0][0].dataHolderIds).toEqual([HOLDER_ID]);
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

    it('sets the questionnaire every participant answered of a Method B data source, and removes it (FDPG-31)', async () => {
      model.findOne.mockReturnValue(chain(stored({ key: 'RKI_PANEL', variableMethod: VariableMethod.B })));

      await service.update('RKI_PANEL', { questionnaireAnsweredByAll: ' SD ' });
      expect(model.updateOne).toHaveBeenLastCalledWith(
        { key: 'RKI_PANEL' },
        { $set: { questionnaireAnsweredByAll: 'SD' }, $unset: {} },
      );

      await service.update('RKI_PANEL', { questionnaireAnsweredByAll: ' ' });
      expect(model.updateOne).toHaveBeenLastCalledWith(
        { key: 'RKI_PANEL' },
        { $set: {}, $unset: { questionnaireAnsweredByAll: 1 } },
      );
    });

    it('refuses the questionnaire every participant answered for a data source without Method B', async () => {
      model.findOne.mockReturnValue(chain(stored({ variableMethod: VariableMethod.A })));
      await expect(service.update('GEMTEX', { questionnaireAnsweredByAll: 'SD' })).rejects.toThrow(BadRequestException);
      expect(model.updateOne).not.toHaveBeenCalled();
    });

    it('treats null like a field that was not sent, for the short name and the questionnaire', async () => {
      model.findOne.mockReturnValue(chain(stored({ key: 'RKI_PANEL', variableMethod: VariableMethod.B })));

      // class-validator's @IsOptional lets null through, so a client can send it.
      await service.update('RKI_PANEL', { shortName: null, questionnaireAnsweredByAll: null });
      expect(model.updateOne).toHaveBeenLastCalledWith({ key: 'RKI_PANEL' }, { $set: {}, $unset: {} });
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

    it('rewrites the form definitions, releases and wave files first, then the record', async () => {
      await service.changeKey('gemtex', ' gemtex_2 ');

      expect(formDefinitionModel.updateMany).toHaveBeenCalledWith(
        { dataSourceKey: 'GEMTEX' },
        { $set: { dataSourceKey: 'GEMTEX_2' } },
      );
      expect(configReleaseModel.updateMany).toHaveBeenCalledWith(
        { dataSourceKey: 'GEMTEX' },
        { $set: { dataSourceKey: 'GEMTEX_2' } },
      );
      expect(waveFileModel.updateMany).toHaveBeenCalledWith(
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
      expect(waveFileModel.updateMany.mock.invocationCallOrder[0]).toBeLessThan(recordWrite);
    });

    it('moves the open form draft with the key (B1)', async () => {
      await service.changeKey('GEMTEX', 'GEMTEX_2');

      expect(formDefinitionModel.updateMany).toHaveBeenCalledWith(
        { openDraftOf: 'GEMTEX' },
        { $set: { openDraftOf: 'GEMTEX_2' } },
      );
      expect(formDefinitionModel.updateMany.mock.invocationCallOrder[1]).toBeLessThan(
        model.updateOne.mock.invocationCallOrder[0],
      );
    });

    test.each([
      ['a form definition', formDefinitionModel],
      ['a release request', configReleaseModel],
      ['a wave file', waveFileModel],
      ['a template', configTemplateModel],
      ['variable guidance', variableGuidanceModel],
    ])('refuses a new key that %s of an earlier data source still holds', async (_what, holder) => {
      holder.exists.mockImplementation(async (filter) =>
        Object.values(filter).includes('OTHER') ? { _id: 'x' } : null,
      );

      await expect(service.changeKey('GEMTEX', 'OTHER')).rejects.toThrow(
        'Stored data of an earlier data source still uses the key OTHER',
      );
      expect(formDefinitionModel.updateMany).not.toHaveBeenCalled();
      expect(model.updateOne).not.toHaveBeenCalled();
    });

    it('refuses a new key that an earlier open form draft still holds', async () => {
      formDefinitionModel.exists.mockImplementation(async (filter) =>
        filter.openDraftOf === 'OTHER' ? { _id: 'x' } : null,
      );

      await expect(service.changeKey('GEMTEX', 'OTHER')).rejects.toThrow(ConflictException);
      expect(formDefinitionModel.updateMany).not.toHaveBeenCalled();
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

      expect(formDefinitionModel.updateMany).toHaveBeenCalledWith(
        { dataSourceKey: 'OTHER' },
        { $set: { dataSourceKey: 'GEMTEX' } },
      );
      expect(formDefinitionModel.updateMany).toHaveBeenLastCalledWith(
        { openDraftOf: 'OTHER' },
        { $set: { openDraftOf: 'GEMTEX' } },
      );
      expect(configReleaseModel.updateMany).toHaveBeenLastCalledWith(
        { dataSourceKey: 'OTHER' },
        { $set: { dataSourceKey: 'GEMTEX' } },
      );
      expect(waveFileModel.updateMany).toHaveBeenLastCalledWith(
        { dataSourceKey: 'OTHER' },
        { $set: { dataSourceKey: 'GEMTEX' } },
      );
    });

    it('sets the collections back when the new key was taken in between', async () => {
      model.updateOne.mockRejectedValue(new mongo.MongoServerError({ code: 11000, message: 'E11000 duplicate key' }));

      await expect(service.changeKey('GEMTEX', 'OTHER')).rejects.toThrow(ConflictException);

      // Twice per field: the key and the open draft, forward and back.
      expect(formDefinitionModel.updateMany).toHaveBeenCalledTimes(4);
      expect(formDefinitionModel.updateMany).toHaveBeenLastCalledWith(
        { openDraftOf: 'OTHER' },
        { $set: { openDraftOf: 'GEMTEX' } },
      );
    });

    it('sets the collections back when a rewrite fails half-way, so the call can be repeated', async () => {
      // The third rewrite: after the form definitions' key and open draft, the release requests fail.
      configReleaseModel.updateMany.mockRejectedValueOnce(new Error('connection lost'));

      await expect(service.changeKey('GEMTEX', 'OTHER')).rejects.toThrow('connection lost');

      expect(formDefinitionModel.updateMany).toHaveBeenCalledWith(
        { dataSourceKey: 'OTHER' },
        { $set: { dataSourceKey: 'GEMTEX' } },
      );
      expect(formDefinitionModel.updateMany).toHaveBeenLastCalledWith(
        { openDraftOf: 'OTHER' },
        { $set: { openDraftOf: 'GEMTEX' } },
      );
      expect(configReleaseModel.updateMany).toHaveBeenLastCalledWith(
        { dataSourceKey: 'OTHER' },
        { $set: { dataSourceKey: 'GEMTEX' } },
      );
      expect(model.updateOne).not.toHaveBeenCalled();
    });

    it('answers with the first error when setting the collections back fails too', async () => {
      configReleaseModel.updateMany
        .mockRejectedValueOnce(new Error('connection lost'))
        .mockRejectedValueOnce(new Error('still down'));

      await expect(service.changeKey('GEMTEX', 'OTHER')).rejects.toThrow('connection lost');
      expect(model.updateOne).not.toHaveBeenCalled();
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

    it('rewrites the open-draft field of the form definitions with the key', () => {
      expect(service.keyHolderFields).toContain('form-definitions.openDraftOf');
      expect(service.keyHolderFields).toContain('form-definitions.dataSourceKey');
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

  /** What the readiness checks read: released form versions, released templates or wave files, accounts. */
  const released = ({
    forms = {} as Record<string, number>,
    variables = [] as { dataSourceKey: string; kind: ConfigReleaseKind }[],
    adminKeys = [] as string[],
  } = {}) => {
    formDefinitionModel.aggregate.mockImplementation(
      async (pipeline: { $match?: { dataSourceKey: { $in: string[] } } }[]) => {
        const keys: string[] = pipeline[0].$match.dataSourceKey.$in;
        return Object.entries(forms)
          .filter(([key]) => keys.includes(key))
          .map(([key, version]) => ({ _id: key, version }));
      },
    );
    configReleaseModel.find.mockImplementation((filter: { dataSourceKey: { $in: string[] } }) => ({
      lean: jest
        .fn()
        .mockResolvedValue(variables.filter((row) => filter.dataSourceKey.$in.includes(row.dataSourceKey))),
    }));
    keycloakService.getUsersByRole.mockResolvedValue(
      adminKeys.map((key) => ({
        username: `dsadmin-${key.toLowerCase()}`,
        attributes: { assignedDataSources: [key] },
      })),
    );
  };

  describe('setActive', () => {
    const ready = () =>
      released({
        forms: { GEMTEX: 1 },
        variables: [{ dataSourceKey: 'GEMTEX', kind: ConfigReleaseKind.Template }],
        adminKeys: ['GEMTEX'],
      });

    test.each([
      [DataSourceConfigStatus.InSetup, true, DataSourceConfigStatus.Active],
      [DataSourceConfigStatus.Paused, true, DataSourceConfigStatus.Active],
      [DataSourceConfigStatus.Active, false, DataSourceConfigStatus.Paused],
    ])('switches %p with active=%p to %p', async (from, active, to) => {
      ready();
      model.findOne.mockReturnValue(chain(stored({ status: from, variableMethod: VariableMethod.A })));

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
      expect(keycloakService.getUsersByRole).not.toHaveBeenCalled();
    });

    it('refuses to switch on a data source researchers cannot use yet, and names what is missing', async () => {
      released();
      model.findOne.mockReturnValue(chain(stored({ variableMethod: VariableMethod.A })));

      const error = await service.setActive('GEMTEX', true).catch((caught) => caught);

      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toEqual(
        expect.objectContaining({
          missing: [
            ReadinessItem.DataSourceAdminAccount,
            ReadinessItem.VariablesReleased,
            ReadinessItem.FormVersionReleased,
          ],
        }),
      );
      expect(model.updateOne).not.toHaveBeenCalled();
    });

    // A paused data source is checked again when it is switched back on (finding 3 of the fix review).
    it('refuses to switch a paused data source on again while researchers cannot use it', async () => {
      released();
      model.findOne.mockReturnValue(
        chain(stored({ status: DataSourceConfigStatus.Paused, variableMethod: VariableMethod.A })),
      );

      const error = await service.setActive('GEMTEX', true).catch((caught) => caught);

      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toEqual(
        expect.objectContaining({
          missing: [
            ReadinessItem.DataSourceAdminAccount,
            ReadinessItem.VariablesReleased,
            ReadinessItem.FormVersionReleased,
          ],
        }),
      );
      expect(model.updateOne).not.toHaveBeenCalled();
    });

    it('lets a paused data source be paused again without checks', async () => {
      model.findOne.mockReturnValue(chain(stored({ status: DataSourceConfigStatus.Paused })));
      await service.setActive('GEMTEX', false);
      expect(formDefinitionModel.aggregate).not.toHaveBeenCalled();
    });
  });

  describe('findMissingBeforeResearchers', () => {
    it('asks Method A for a released template, not a wave file', async () => {
      released({
        forms: { GEMTEX: 2 },
        variables: [{ dataSourceKey: 'GEMTEX', kind: ConfigReleaseKind.WaveFile }],
        adminKeys: ['GEMTEX'],
      });
      await expect(
        service.findMissingBeforeResearchers({ key: 'GEMTEX', variableMethod: VariableMethod.A }),
      ).resolves.toEqual([ReadinessItem.VariablesReleased]);
    });

    it('asks Method B for a released wave file of the data dictionary', async () => {
      released({
        forms: { RKI_PANEL: 1 },
        variables: [{ dataSourceKey: 'RKI_PANEL', kind: ConfigReleaseKind.WaveFile }],
        adminKeys: ['RKI_PANEL'],
      });
      await expect(
        service.findMissingBeforeResearchers({ key: 'RKI_PANEL', variableMethod: VariableMethod.B }),
      ).resolves.toEqual([]);
    });

    it('asks Method C for neither template nor dictionary', async () => {
      released({ forms: { DIFE: 1 }, adminKeys: ['DIFE'] });
      await expect(
        service.findMissingBeforeResearchers({ key: 'DIFE', variableMethod: VariableMethod.C }),
      ).resolves.toEqual([]);
    });

    it('counts only DataSourceAdmin accounts that hold the key', async () => {
      released({ forms: { GEMTEX: 1 }, adminKeys: ['RKI_PANEL'] });
      await expect(
        service.findMissingBeforeResearchers({ key: 'GEMTEX', variableMethod: VariableMethod.C }),
      ).resolves.toEqual([ReadinessItem.DataSourceAdminAccount]);
      expect(keycloakService.getUsersByRole).toHaveBeenCalledWith(Role.DataSourceAdmin);
    });
  });

  describe('page 1 (FDPG-26)', () => {
    const record = (key: string, extra: Record<string, unknown> = {}) => ({
      key,
      shortName: key,
      name: { en: `${key} cohort` },
      status: DataSourceConfigStatus.Active,
      variableMethod: VariableMethod.C,
      firstDataHolderId: HOLDER_ID,
      dataHolderIds: [HOLDER_ID],
      ...extra,
    });

    beforeEach(() => {
      dataHolderService.findNames.mockResolvedValue(new Map([[HOLDER_ID, { en: 'Holder' }]]));
      dataSourceService.findDetailsForResearchers.mockResolvedValue(new Map());
    });

    it('offers only active data sources with their form and variables released', async () => {
      model.find.mockReturnValue(
        chain([
          record('DIFE', { hubExternalIdentifier: 'nfdi4health-9' }),
          record('GEMTEX', { variableMethod: VariableMethod.A }),
          record('NOFORM'),
        ]),
      );
      dataSourceService.findDetailsForResearchers.mockResolvedValue(
        new Map([
          [
            'nfdi4health-9',
            {
              externalIdentifier: 'nfdi4health-9',
              titles: [{ language: 'en', value: 'EPIC-Potsdam', _id: 'x' }],
              descriptions: [],
              keywords: ['nutrition'],
            },
          ],
        ]),
      );
      released({ forms: { DIFE: 2, GEMTEX: 1 } });

      const offered = await service.findOffered();

      expect(model.find).toHaveBeenCalledWith({ status: DataSourceConfigStatus.Active });
      expect(offered.map((row) => [row.key, row.formVersion])).toEqual([['DIFE', 2]]);
      expect(offered[0].dataHolders).toEqual([{ _id: HOLDER_ID, name: { en: 'Holder' } }]);
      expect(offered[0].hubRecord).toEqual({
        externalIdentifier: 'nfdi4health-9',
        titles: [{ language: 'en', value: 'EPIC-Potsdam' }],
        descriptions: [],
        keywords: ['nutrition'],
      });
      expect(keycloakService.getUsersByRole).not.toHaveBeenCalled();
    });

    it('narrows the offered list by the search and "titles only" (FDPG-27)', async () => {
      const otherHolder = '65a000000000000000000002';
      model.find.mockReturnValue(
        chain([
          record('DIFE', { description: { en: 'Nutrition and chronic disease' } }),
          record('GEMTEX', { dataHolderIds: [HOLDER_ID, otherHolder] }),
        ]),
      );
      dataHolderService.findNames.mockResolvedValue(
        new Map([
          [HOLDER_ID, { en: 'Holder' }],
          [otherHolder, { en: 'Other holder' }],
        ]),
      );
      released({ forms: { DIFE: 1, GEMTEX: 1 } });

      const keysOf = async (search: Record<string, unknown>) =>
        (await service.findOffered(search)).map((row) => row.key);

      expect(await keysOf({})).toEqual(['DIFE', 'GEMTEX']);
      expect(await keysOf({ search: 'NUTRITION' })).toEqual(['DIFE']);
      expect(await keysOf({ search: 'nutrition', titlesOnly: true })).toEqual([]);
      expect(await keysOf({ search: 'other holder' })).toEqual(['GEMTEX']);
      expect(await keysOf({ search: 'other holder', titlesOnly: true })).toEqual([]);
      expect(await keysOf({ search: '.*' })).toEqual([]);
      expect(model.find).toHaveBeenCalledWith({ status: DataSourceConfigStatus.Active });
    });

    it('answers an empty list without reading releases when nothing is active', async () => {
      model.find.mockReturnValue(chain([]));
      await expect(service.findOffered()).resolves.toEqual([]);
      expect(formDefinitionModel.aggregate).not.toHaveBeenCalled();
    });

    it('shows a paused data source to researchers, but no longer offers its form version', async () => {
      released({ forms: { GEMTEX: 4 } });
      model.findOne.mockReturnValue(chain(record('GEMTEX', { status: DataSourceConfigStatus.Paused })));
      await expect(service.findForResearchers('gemtex')).resolves.toEqual(
        expect.objectContaining({ key: 'GEMTEX', status: DataSourceConfigStatus.Paused, formVersion: 4 }),
      );

      model.findOne.mockReturnValue(chain(null));
      await expect(service.findOfferedFormVersion('gemtex')).resolves.toBeUndefined();
    });

    it('answers 404 for a data source researchers cannot see', async () => {
      released();
      model.findOne.mockReturnValue(chain(record('GEMTEX')));
      await expect(service.findForResearchers('GEMTEX')).rejects.toThrow(NotFoundException);
    });

    it('gives a new application the highest released form version', async () => {
      released({ forms: { DIFE: 3 } });
      model.findOne.mockReturnValue(chain(record('DIFE')));
      await expect(service.findOfferedFormVersion(' dife ')).resolves.toBe(3);
      expect(model.findOne).toHaveBeenCalledWith({ key: 'DIFE', status: DataSourceConfigStatus.Active });
    });
  });

  describe('getReadiness ("Before researchers see it", FDPG-26)', () => {
    it('lists the four steps with their state', async () => {
      released({ forms: { GEMTEX: 1 }, adminKeys: ['GEMTEX'] });
      model.findOne.mockReturnValue(
        chain(stored({ variableMethod: VariableMethod.A, status: DataSourceConfigStatus.InSetup })),
      );

      const readiness = await service.getReadiness('GEMTEX');

      expect(readiness.variablesNeeded).toBe(true);
      expect(readiness.steps).toEqual([
        { item: ReadinessItem.DataSourceAdminAccount, state: ReadinessState.Done },
        { item: ReadinessItem.VariablesReleased, state: ReadinessState.Missing },
        { item: ReadinessItem.FormVersionReleased, state: ReadinessState.Done },
        { item: 'ACTIVE', state: ReadinessState.Missing },
      ]);
    });

    it('counts the variables as done for Method C and the account as unknown when Keycloak fails', async () => {
      released({ forms: { GEMTEX: 2 } });
      keycloakService.getUsersByRole.mockRejectedValue(new Error('down'));
      model.findOne.mockReturnValue(
        chain(stored({ variableMethod: VariableMethod.C, status: DataSourceConfigStatus.Active })),
      );

      const readiness = await service.getReadiness('GEMTEX');

      expect(readiness.variablesNeeded).toBe(false);
      expect(readiness.steps.map((step) => step.state)).toEqual([
        ReadinessState.Unknown,
        ReadinessState.Done,
        ReadinessState.Done,
        ReadinessState.Done,
      ]);
    });
  });

  describe('decideWithdrawn (FDPG-26)', () => {
    const actor = { userId: 'u-1', fullName: 'Ada Admin', username: 'ada', singleKnownRole: Role.Admin };
    const withdrawnRecord = (status: DataSourceConfigStatus) =>
      chain(stored({ status, hubExternalIdentifier: 'HUB-1', variableMethod: VariableMethod.A }));

    beforeEach(() => {
      dataSourceService.findWithdrawnDates.mockResolvedValue(new Map([['HUB-1', new Date('2026-12-01')]]));
    });

    it('"Hide" pauses an active data source and records the choice', async () => {
      model.findOne.mockReturnValue(withdrawnRecord(DataSourceConfigStatus.Active));

      await service.decideWithdrawn('GEMTEX', WithdrawnChoice.Hide, actor);

      const [filter, update] = model.updateOne.mock.calls[0];
      expect(filter).toEqual({ key: 'GEMTEX' });
      expect(update.$set.status).toBe(DataSourceConfigStatus.Paused);
      expect(update.$set.withdrawnDecision).toEqual(
        expect.objectContaining({ choice: WithdrawnChoice.Hide, byUserId: 'u-1', byName: 'Ada Admin' }),
      );
      expect(update.$push.changes.action).toBe(DataSourceChangeAction.WithdrawnHide);
    });

    it('"Hide" keeps a data source in setup in setup', async () => {
      model.findOne.mockReturnValue(withdrawnRecord(DataSourceConfigStatus.InSetup));
      await service.decideWithdrawn('GEMTEX', WithdrawnChoice.Hide, actor);
      expect(model.updateOne.mock.calls[0][1].$set.status).toBeUndefined();
    });

    it('"Keep visible" changes nothing but the recorded choice', async () => {
      model.findOne.mockReturnValue(withdrawnRecord(DataSourceConfigStatus.Active));

      await service.decideWithdrawn('GEMTEX', WithdrawnChoice.KeepVisible, actor);

      const update = model.updateOne.mock.calls[0][1];
      expect(update.$set.status).toBeUndefined();
      expect(update.$set.withdrawnDecision.choice).toBe(WithdrawnChoice.KeepVisible);
      expect(update.$push.changes.action).toBe(DataSourceChangeAction.WithdrawnKeepVisible);
    });

    it('refuses a data source whose Hub record was not withdrawn', async () => {
      dataSourceService.findWithdrawnDates.mockResolvedValue(new Map());
      model.findOne.mockReturnValue(withdrawnRecord(DataSourceConfigStatus.Active));
      await expect(service.decideWithdrawn('GEMTEX', WithdrawnChoice.Hide, actor)).rejects.toThrow(ConflictException);
      expect(model.updateOne).not.toHaveBeenCalled();
    });

    it('refuses a data source made by hand', async () => {
      model.findOne.mockReturnValue(chain(stored({ status: DataSourceConfigStatus.Active })));
      await expect(service.decideWithdrawn('GEMTEX', WithdrawnChoice.Hide, actor)).rejects.toThrow(ConflictException);
    });
  });
});
