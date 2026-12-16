import { ConflictException } from '@nestjs/common';
import { ConfigReleaseKind, ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { FormDefinitionState } from 'src/modules/form-definition/enum/form-definition.enum';
import { DataSourceConfigStatus, ReadinessItem, VariableMethod } from '../enum/data-source-config.enum';
import { DataSourceConfigService } from '../service/data-source-config.service';

/**
 * Switching a Method C data source on. It offers researchers a text field and no file, so it needs neither a
 * template nor a data dictionary: a DataSourceAdmin account with its key and its first released form version
 * are everything "Before researchers see it" asks of it.
 */
describe('a Method C data source', () => {
  const lean = (result: unknown) => ({ sort: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(result) });

  const model = { findOne: jest.fn(), find: jest.fn(), updateOne: jest.fn() };
  const formDefinitionModel = { aggregate: jest.fn() };
  const configReleaseModel = { find: jest.fn() };
  const dataHolderService = { findNames: jest.fn() };
  const dataSourceService = { findWithdrawnDates: jest.fn(), findDetailsForResearchers: jest.fn() };
  const keycloakService = { getUsersByRole: jest.fn() };
  const service = new DataSourceConfigService(
    model as never,
    formDefinitionModel as never,
    configReleaseModel as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    dataHolderService as never,
    dataSourceService as never,
    keycloakService as never,
  );

  const record = (extra: Record<string, unknown> = {}) => ({
    key: 'DIFE',
    shortName: 'EPIC-Potsdam',
    name: { en: 'EPIC-Potsdam' },
    variableMethod: VariableMethod.C,
    status: DataSourceConfigStatus.InSetup,
    firstDataHolderId: '65a000000000000000000001',
    dataHolderIds: ['65a000000000000000000001'],
    ...extra,
  });

  /** What the database holds: the released form versions per key, and the accounts that hold a key. */
  const stored = ({ forms = {} as Record<string, number>, adminKeys = [] as string[] } = {}) => {
    formDefinitionModel.aggregate.mockResolvedValue(
      Object.entries(forms).map(([key, version]) => ({ _id: key, version })),
    );
    configReleaseModel.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });
    keycloakService.getUsersByRole.mockResolvedValue(
      adminKeys.map((key) => ({ username: `dsadmin-${key}`, attributes: { assignedDataSources: [key] } })),
    );
  };

  beforeEach(() => {
    jest.resetAllMocks();
    dataSourceService.findWithdrawnDates.mockResolvedValue(new Map());
    dataHolderService.findNames.mockResolvedValue(new Map([['65a000000000000000000001', { en: 'DIfE' }]]));
    dataSourceService.findDetailsForResearchers.mockResolvedValue(new Map());
    model.updateOne.mockResolvedValue({ modifiedCount: 1 });
  });

  it('is switched on once it has an account and its first form version, with nothing else released', async () => {
    stored({ forms: { DIFE: 1 }, adminKeys: ['DIFE'] });
    model.findOne.mockReturnValue(lean(record()));

    const result = await service.setActive('dife', true);

    expect(model.updateOne).toHaveBeenCalledWith({ key: 'DIFE' }, { $set: { status: DataSourceConfigStatus.Active } });
    expect(result.key).toBe('DIFE');
    expect(configReleaseModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ConfigReleaseStatus.Released,
        kind: { $in: [ConfigReleaseKind.Template, ConfigReleaseKind.WaveFile] },
      }),
      expect.anything(),
    );
  });

  it('is not switched on before its first form version is released, and no template is asked of it', async () => {
    stored({ adminKeys: ['DIFE'] });
    model.findOne.mockReturnValue(lean(record()));

    const error = await service.setActive('DIFE', true).catch((caught) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toEqual(expect.objectContaining({ missing: [ReadinessItem.FormVersionReleased] }));
    expect(model.updateOne).not.toHaveBeenCalled();
  });

  it('reaches page 1 with the form version a new application starts with', async () => {
    stored({ forms: { DIFE: 4 } });
    model.find.mockReturnValue(lean([record({ status: DataSourceConfigStatus.Active })]));

    const offered = await service.findOffered();

    expect(offered.map((row) => [row.key, row.variableMethod, row.formVersion])).toEqual([
      ['DIFE', VariableMethod.C, 4],
    ]);
    expect(formDefinitionModel.aggregate).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ $match: expect.objectContaining({ state: FormDefinitionState.Released }) }),
      ]),
    );
  });
});
