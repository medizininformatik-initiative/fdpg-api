import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ConfigReleaseKind, ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { ConfigRelease, ConfigReleaseSchema } from 'src/modules/config-release/schema/config-release.schema';
import { ConfigTemplate, ConfigTemplateSchema } from 'src/modules/config-template/schema/config-template.schema';
import { VariableGuidance, VariableGuidanceSchema } from 'src/modules/config-template/schema/variable-guidance.schema';
import { TextImage, TextImageSchema } from 'src/modules/guide/images/text-image.schema';
import { WaveFile, WaveFileSchema } from 'src/modules/data-dictionary/schema/wave-file.schema';
import { DataHolderService } from 'src/modules/data-holder/data-holder.service';
import { DataSourceService } from 'src/modules/data-source/service/data-source.service';
import { FormDefinitionState } from 'src/modules/form-definition/enum/form-definition.enum';
import { FormDefinition, FormDefinitionSchema } from 'src/modules/form-definition/schema/form-definition.schema';
import { KeycloakService } from 'src/modules/user/keycloak.service';
import { describeWithMongo, MongoTestContext } from 'src/test/mongo-test.helper';
import { DataSourceConfigStatus, ReadinessItem, VariableMethod } from '../enum/data-source-config.enum';
import { DataSourceConfig, DataSourceConfigSchema } from '../schema/data-source-config.schema';
import { DataSourceConfigService } from '../service/data-source-config.service';

const HOLDER_ID = '65a000000000000000000001';

const keycloakService = { getUsersByRole: jest.fn() };

/** The release queries of page 1 against a real database (FDPG-26). */
describeWithMongo(
  'DataSourceConfigServiceIT',
  [
    MongooseModule.forFeature([
      { name: DataSourceConfig.name, schema: DataSourceConfigSchema },
      { name: FormDefinition.name, schema: FormDefinitionSchema },
      { name: ConfigRelease.name, schema: ConfigReleaseSchema },
      { name: WaveFile.name, schema: WaveFileSchema },
      { name: ConfigTemplate.name, schema: ConfigTemplateSchema },
      { name: VariableGuidance.name, schema: VariableGuidanceSchema },
      { name: TextImage.name, schema: TextImageSchema },
    ]),
    DataSourceConfigService,
    {
      provide: DataHolderService,
      useValue: { findNames: jest.fn().mockResolvedValue(new Map([[HOLDER_ID, { en: 'Holder' }]])) },
    },
    {
      provide: DataSourceService,
      useValue: { findDetailsForResearchers: jest.fn().mockResolvedValue(new Map()), findWithdrawnDates: jest.fn() },
    },
    { provide: KeycloakService, useValue: keycloakService },
  ],
  (getContext) => {
    let context: MongoTestContext;
    let service: DataSourceConfigService;
    let configModel: Model<DataSourceConfig>;
    let formModel: Model<FormDefinition>;
    let releaseModel: Model<ConfigRelease>;

    const record = (key: string, variableMethod: VariableMethod, status = DataSourceConfigStatus.Active) =>
      configModel.create({
        key,
        shortName: key,
        name: { en: `${key} cohort` },
        variableMethod,
        firstDataHolderId: HOLDER_ID,
        dataHolderIds: [HOLDER_ID],
        status,
      });

    const form = (dataSourceKey: string, state: FormDefinitionState, version?: number) =>
      formModel.create({ dataSourceKey, state, version });

    const release = (dataSourceKey: string, kind: ConfigReleaseKind, status: ConfigReleaseStatus) =>
      releaseModel.create({ dataSourceKey, kind, status, targetId: 'target', requestedBy: 'dsadmin' });

    beforeEach(async () => {
      context = getContext();
      service = context.app.get(DataSourceConfigService);
      configModel = context.app.get(getModelToken(DataSourceConfig.name));
      formModel = context.app.get(getModelToken(FormDefinition.name));
      releaseModel = context.app.get(getModelToken(ConfigRelease.name));
      await Promise.all([configModel.deleteMany({}), formModel.deleteMany({}), releaseModel.deleteMany({})]);
      // The unique index on the open draft is what a key change must not trip over.
      await formModel.syncIndexes();
      keycloakService.getUsersByRole.mockResolvedValue([]);
    });

    it('offers the highest released form version and leaves drafts, pending releases and paused sources out', async () => {
      await record('DIFE', VariableMethod.C);
      await record('GEMTEX', VariableMethod.A);
      await record('RKI_PANEL', VariableMethod.B);
      await record('PAUSED', VariableMethod.C, DataSourceConfigStatus.Paused);
      await form('DIFE', FormDefinitionState.Released, 1);
      await form('DIFE', FormDefinitionState.Released, 2);
      await form('DIFE', FormDefinitionState.Draft);
      await form('GEMTEX', FormDefinitionState.Released, 1);
      await release('GEMTEX', ConfigReleaseKind.Template, ConfigReleaseStatus.Pending);
      await form('RKI_PANEL', FormDefinitionState.Released, 1);
      await release('RKI_PANEL', ConfigReleaseKind.WaveFile, ConfigReleaseStatus.Released);
      await form('PAUSED', FormDefinitionState.Released, 1);

      const offered = await service.findOffered();

      expect(offered.map((row) => [row.key, row.formVersion])).toEqual([
        ['DIFE', 2],
        ['RKI_PANEL', 1],
      ]);
      await expect(service.findOfferedFormVersion('GEMTEX')).resolves.toBeUndefined();
      await expect(service.findOfferedFormVersion('PAUSED')).resolves.toBeUndefined();
      await expect(service.findForResearchers('PAUSED')).resolves.toEqual(
        expect.objectContaining({ key: 'PAUSED', formVersion: 1 }),
      );
    });

    it('searches only what researchers may choose, and takes special characters as text (FDPG-27)', async () => {
      await record('DIFE', VariableMethod.C);
      await record('PAUSED', VariableMethod.C, DataSourceConfigStatus.Paused);
      await form('DIFE', FormDefinitionState.Released, 1);
      await form('PAUSED', FormDefinitionState.Released, 1);
      await configModel.updateOne({ key: 'DIFE' }, { description: { en: 'Nutrition (1994) [EPIC] $where .*' } });

      const keysOf = async (search: Record<string, unknown>) =>
        (await service.findOffered(search)).map((row) => row.key);

      expect(await keysOf({ search: 'cohort' })).toEqual(['DIFE']);
      expect(await keysOf({ search: 'paused' })).toEqual([]);
      expect(await keysOf({ search: '(1994) [epic] $where .*' })).toEqual(['DIFE']);
      expect(await keysOf({ search: '[epic] $where .*', titlesOnly: true })).toEqual([]);
      expect(await keysOf({ search: '^d' })).toEqual([]);
      expect(await keysOf({ search: '{"$ne":null}' })).toEqual([]);
      expect(await keysOf({ search: 'holder' })).toEqual(['DIFE']);
      expect(await keysOf({ search: 'holder', titlesOnly: true })).toEqual([]);
    });

    it('refuses to switch on until the account, the template and the first form are there', async () => {
      await record('GEMTEX', VariableMethod.A, DataSourceConfigStatus.InSetup);

      await expect(service.setActive('GEMTEX', true)).rejects.toMatchObject({
        response: expect.objectContaining({
          missing: [
            ReadinessItem.DataSourceAdminAccount,
            ReadinessItem.VariablesReleased,
            ReadinessItem.FormVersionReleased,
          ],
        }),
      });

      keycloakService.getUsersByRole.mockResolvedValue([
        { username: 'dsadmin-gemtex', attributes: { assignedDataSources: ['GEMTEX'] } },
      ]);
      await form('GEMTEX', FormDefinitionState.Released, 1);
      await release('GEMTEX', ConfigReleaseKind.Template, ConfigReleaseStatus.Released);

      const result = await service.setActive('GEMTEX', true);

      expect(result.status).toBe(DataSourceConfigStatus.Active);
    });

    describe('changeKey with an open form draft (B1)', () => {
      const openDraft = (key: string) =>
        formModel.create({ dataSourceKey: key, state: FormDefinitionState.Draft, openDraftOf: key });

      it('moves the open draft with the key, so the editor of the new key finds it', async () => {
        await record('GEMTEX', VariableMethod.C, DataSourceConfigStatus.InSetup);
        const draft = await openDraft('GEMTEX');

        await service.changeKey('GEMTEX', 'GEMTEX2');

        const moved = await formModel.findById(draft._id).lean();
        expect(moved).toEqual(expect.objectContaining({ dataSourceKey: 'GEMTEX2', openDraftOf: 'GEMTEX2' }));
        expect(await formModel.exists({ openDraftOf: 'GEMTEX' })).toBeNull();
        expect(await formModel.exists({ dataSourceKey: 'GEMTEX' })).toBeNull();
        expect(await configModel.exists({ key: 'GEMTEX2' })).not.toBeNull();
      });

      it('leaves no draft behind for a later data source with the old key', async () => {
        await record('GEMTEX', VariableMethod.C, DataSourceConfigStatus.InSetup);
        await openDraft('GEMTEX');
        await service.changeKey('GEMTEX', 'GEMTEX2');

        await record('GEMTEX', VariableMethod.C, DataSourceConfigStatus.InSetup);

        expect(await formModel.countDocuments({ $or: [{ dataSourceKey: 'GEMTEX' }, { openDraftOf: 'GEMTEX' }] })).toBe(
          0,
        );
      });

      it('sets the open draft back when the record changed in between', async () => {
        await record('GEMTEX', VariableMethod.C, DataSourceConfigStatus.InSetup);
        const draft = await openDraft('GEMTEX');
        // The record is switched on while the key change runs: the record write then matches nothing.
        const updateOne = configModel.updateOne.bind(configModel);
        const spy = jest.spyOn(configModel, 'updateOne').mockImplementationOnce(((filter, update) => {
          return configModel
            .updateOne({ key: 'GEMTEX' }, { $set: { status: DataSourceConfigStatus.Active } })
            .then(() => updateOne(filter, update));
        }) as typeof configModel.updateOne);

        await expect(service.changeKey('GEMTEX', 'GEMTEX2')).rejects.toThrow(
          'The data source changed while its key was being changed',
        );
        spy.mockRestore();

        const back = await formModel.findById(draft._id).lean();
        expect(back).toEqual(expect.objectContaining({ dataSourceKey: 'GEMTEX', openDraftOf: 'GEMTEX' }));
        expect(await formModel.exists({ openDraftOf: 'GEMTEX2' })).toBeNull();
      });

      it('refuses a new key that an earlier open draft still holds, and changes nothing', async () => {
        await record('GEMTEX', VariableMethod.C, DataSourceConfigStatus.InSetup);
        const draft = await openDraft('GEMTEX');
        const leftover = await openDraft('OLD');

        await expect(service.changeKey('GEMTEX', 'OLD')).rejects.toThrow(
          'Stored data of an earlier data source still uses the key OLD',
        );

        expect(await formModel.findById(draft._id).lean()).toEqual(
          expect.objectContaining({ dataSourceKey: 'GEMTEX', openDraftOf: 'GEMTEX' }),
        );
        expect(await formModel.findById(leftover._id).lean()).toEqual(
          expect.objectContaining({ dataSourceKey: 'OLD', openDraftOf: 'OLD' }),
        );
        expect(await configModel.exists({ key: 'GEMTEX' })).not.toBeNull();
      });
    });
  },
);
