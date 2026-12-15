import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { ConfigReleaseKind, ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { ConfigRelease, ConfigReleaseSchema } from 'src/modules/config-release/schema/config-release.schema';
import { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { describeWithMongo, MongoTestContext } from 'src/test/mongo-test.helper';
import { WaveFileStatus, WaveSelectionErrorCode } from '../enum/data-dictionary.enum';
import { DictionaryVariable, WaveFile, WaveFileSchema } from '../schema/wave-file.schema';
import { ResearcherDictionaryService } from '../service/researcher-dictionary.service';

const sources: Record<string, { variableMethod: VariableMethod; questionnaireAnsweredByAll?: string }> = {
  RKI_PANEL: { variableMethod: VariableMethod.B, questionnaireAnsweredByAll: 'SD' },
  SECOND_B: { variableMethod: VariableMethod.B },
  GEMTEX: { variableMethod: VariableMethod.A },
};
const dataSourceConfigService = {
  findByKey: jest.fn(async (key: string) => (sources[key] ? { key, ...sources[key] } : null)),
  findForResearchers: jest.fn(async (key: string) => {
    if (!sources[key]) {
      throw new NotFoundException();
    }
    return { key, variableMethod: sources[key].variableMethod };
  }),
};

const variable = (name: string, questionnaires: string[], overrides: Partial<DictionaryVariable> = {}) => ({
  name,
  text: `Text ${name}`,
  type: 'string',
  level1: 'Kapitel',
  level2: 'Thema',
  questionnaires,
  extra: { internal: true },
  ...overrides,
});

/** The researchers' dictionary and the check of a selection against a real database (FDPG-32, FDPG-31). */
describeWithMongo(
  'ResearcherDictionaryServiceIT',
  [
    MongooseModule.forFeature([
      { name: WaveFile.name, schema: WaveFileSchema },
      { name: ConfigRelease.name, schema: ConfigReleaseSchema },
    ]),
    ResearcherDictionaryService,
    { provide: DataSourceConfigService, useValue: dataSourceConfigService },
  ],
  (getContext) => {
    let context: MongoTestContext;
    let service: ResearcherDictionaryService;
    let waveFileModel: Model<WaveFile>;
    let releaseModel: Model<ConfigRelease>;

    /** A stored wave file; with `release`, its request is released at that time (the minimal release's result). */
    const addFile = async (
      key: string,
      wave: string | null,
      version: string,
      variables: ReturnType<typeof variable>[],
      release?: { status: ConfigReleaseStatus; at: Date },
    ): Promise<string> => {
      const file = await waveFileModel.create({
        dataSourceKey: key,
        readable: true,
        wave,
        version,
        packageTitle: `Panel ${wave ?? ''}`.trim(),
        variables,
        problems: [],
        summary: {
          variables: variables.length,
          level1: 1,
          level2: 1,
          questionnaires: [...new Set(variables.flatMap((v) => v.questionnaires))].sort(),
          errorCount: 0,
          warningCount: 0,
        },
        fileName: `${key}-${wave}-${version}.json`,
        fileSize: 100,
        uploadedBy: 'dsadmin',
        uploadedAt: new Date(),
      });
      if (release) {
        await releaseModel.create({
          dataSourceKey: key,
          kind: ConfigReleaseKind.WaveFile,
          targetId: String(file._id),
          wave: wave ?? undefined,
          status: release.status,
          changeNote: { en: 'note' },
          requestedBy: 'dsadmin',
          requestedAt: new Date(release.at.getTime() - 1000),
          decidedAt: release.status === ConfigReleaseStatus.Pending ? undefined : release.at,
          decidedBy: release.status === ConfigReleaseStatus.Pending ? undefined : 'admin',
        });
      }
      return String(file._id);
    };
    const released = (at: string) => ({ status: ConfigReleaseStatus.Released, at: new Date(at) });

    let wave2023: string;
    let wave2024v1: string;
    let wave2024v2: string;
    let wave2025Pending: string;
    let wave2025Draft: string;

    beforeEach(async () => {
      context = getContext();
      service = context.app.get(ResearcherDictionaryService);
      waveFileModel = context.app.get(getModelToken(WaveFile.name));
      releaseModel = context.app.get(getModelToken(ConfigRelease.name));
      await Promise.all([waveFileModel.deleteMany({}), releaseModel.deleteMany({})]);

      wave2023 = await addFile('RKI_PANEL', '2023', '1.0', [variable('age', ['A', 'SD'])], released('2026-12-01'));
      wave2024v1 = await addFile(
        'RKI_PANEL',
        '2024',
        '1.0',
        [variable('age', ['A', 'B', 'C', 'D', 'SD']), variable('gad1', ['A']), variable('old', ['B'])],
        released('2026-12-02'),
      );
      wave2024v2 = await addFile(
        'RKI_PANEL',
        '2024',
        '1.1',
        [variable('age', ['A', 'B', 'C', 'D', 'SD']), variable('gad1', ['A']), variable('phq1', ['B'])],
        released('2026-12-10'),
      );
      wave2025Pending = await addFile('RKI_PANEL', '2025', '1.0', [variable('age', ['A'])], {
        status: ConfigReleaseStatus.Pending,
        at: new Date('2026-12-11'),
      });
      wave2025Draft = await addFile('RKI_PANEL', '2026', '0.1', [variable('age', ['A'])]);
    });

    describe('findDictionary', () => {
      it('lists the current release of each wave, newest wave first, with the questionnaire rule', async () => {
        const dictionary = await service.findDictionary('rki_panel');

        expect(dictionary.key).toBe('RKI_PANEL');
        expect(dictionary.questionnaireAnsweredByAll).toBe('SD');
        expect(dictionary.waves.map((file) => [file.wave, file.version, file.status])).toEqual([
          ['2024', '1.1', WaveFileStatus.Released],
          ['2023', '1.0', WaveFileStatus.Released],
        ]);
        expect(dictionary.waves[0]).toEqual({
          _id: wave2024v2,
          wave: '2024',
          version: '1.1',
          packageTitle: 'Panel 2024',
          packageDescription: undefined,
          status: WaveFileStatus.Released,
          variableCount: 3,
          questionnaires: ['A', 'B', 'C', 'D', 'SD'],
        });
      });

      it('answers a second Method B data source the same way, without a questionnaire rule (FDPG-31)', async () => {
        await addFile('SECOND_B', null, '2.0', [variable('bmi', ['X1'])], released('2026-12-05'));

        const dictionary = await service.findDictionary('SECOND_B');

        expect(dictionary.questionnaireAnsweredByAll).toBeUndefined();
        expect(dictionary.waves).toEqual([expect.objectContaining({ wave: null, version: '2.0', variableCount: 1 })]);
      });

      it('refuses MII with 403, another method with 409 and an unknown key with 404', async () => {
        await expect(service.findDictionary('MII')).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.findDictionary('GEMTEX')).rejects.toBeInstanceOf(ConflictException);
        await expect(service.findDictionary('NOPE')).rejects.toBeInstanceOf(NotFoundException);
      });
    });

    describe('findFile', () => {
      it('opens a released file with its variables, without the properties researchers do not need', async () => {
        const file = await service.findFile('RKI_PANEL', wave2024v2);

        expect(file.variables.map((v) => v.name)).toEqual(['age', 'gad1', 'phq1']);
        expect(file.variables[1]).toEqual(
          expect.objectContaining({ name: 'gad1', text: 'Text gad1', level1: 'Kapitel', questionnaires: ['A'] }),
        );
        expect(file.variables[1]).not.toHaveProperty('extra');
      });

      it('opens a retired file, which applications keep', async () => {
        await expect(service.findFile('RKI_PANEL', wave2024v1)).resolves.toMatchObject({
          version: '1.0',
          status: WaveFileStatus.Retired,
        });
      });

      it('does not open a file that waits for release, a draft, a bad id or another source', async () => {
        await expect(service.findFile('RKI_PANEL', wave2025Pending)).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.findFile('RKI_PANEL', wave2025Draft)).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.findFile('RKI_PANEL', 'not-an-id')).rejects.toBeInstanceOf(NotFoundException);
        await expect(service.findFile('SECOND_B', wave2024v2)).rejects.toBeInstanceOf(NotFoundException);
      });
    });

    describe('checkSelections', () => {
      const codeOf = async (promise: Promise<unknown>) => {
        const error = await promise.then(
          () => undefined,
          (e) => e,
        );
        expect(error).toBeInstanceOf(BadRequestException);
        return (error.getResponse() as { code: string }).code;
      };

      it('stores the wave and the version from the file, names trimmed and without repeats', async () => {
        await expect(
          service.checkSelections(
            'RKI_PANEL',
            [{ fileId: wave2024v2, wave: 'forged', version: '9', variables: [' gad1', 'age', 'gad1'] }],
            undefined,
            false,
          ),
        ).resolves.toEqual([{ fileId: wave2024v2, wave: '2024', version: '1.1', variables: ['gad1', 'age'] }]);
      });

      it('keeps a retired file the application already holds, and refuses it as a new choice', async () => {
        const held = [{ fileId: wave2024v1, wave: '2024', version: '1.0', variables: ['old'] }];

        await expect(
          service.checkSelections('RKI_PANEL', [{ fileId: wave2024v1, variables: ['old', 'gad1'] }], held, false),
        ).resolves.toEqual([{ fileId: wave2024v1, wave: '2024', version: '1.0', variables: ['old', 'gad1'] }]);
        expect(
          await codeOf(service.checkSelections('RKI_PANEL', [{ fileId: wave2024v1, variables: [] }], [], false)),
        ).toBe(WaveSelectionErrorCode.FileNotReleased);
      });

      it('refuses a file that is not released, or belongs to another data source', async () => {
        for (const fileId of [wave2025Pending, wave2025Draft, 'not-an-id']) {
          expect(await codeOf(service.checkSelections('RKI_PANEL', [{ fileId, variables: [] }], [], false))).toBe(
            WaveSelectionErrorCode.FileNotReleased,
          );
        }
        await addFile('SECOND_B', null, '2.0', [variable('bmi', [])], released('2026-12-05'));
        expect(
          await codeOf(service.checkSelections('SECOND_B', [{ fileId: wave2024v2, variables: [] }], [], false)),
        ).toBe(WaveSelectionErrorCode.FileNotReleased);
      });

      it('refuses a variable the file does not hold, naming it', async () => {
        const error = await service
          .checkSelections('RKI_PANEL', [{ fileId: wave2024v2, variables: ['age', 'old', 'nope'] }], [], false)
          .catch((e) => e);

        expect(error.getResponse()).toMatchObject({
          code: WaveSelectionErrorCode.UnknownVariables,
          wave: '2024',
          version: '1.1',
          unknown: ['old', 'nope'],
        });
      });

      it('refuses the same wave twice', async () => {
        const held = [{ fileId: wave2024v1, wave: '2024', version: '1.0', variables: [] }];
        expect(
          await codeOf(
            service.checkSelections(
              'RKI_PANEL',
              [
                { fileId: wave2024v1, variables: [] },
                { fileId: wave2024v2, variables: [] },
              ],
              held,
              false,
            ),
          ),
        ).toBe(WaveSelectionErrorCode.WaveChosenTwice);
      });

      it('lets a draft hold a wave without variables, but not a hand-in', async () => {
        const selections = [
          { fileId: wave2024v2, variables: ['gad1'] },
          { fileId: wave2023, variables: [] },
        ];
        await expect(service.checkSelections('RKI_PANEL', selections, [], false)).resolves.toHaveLength(2);
        expect(await codeOf(service.checkSelections('RKI_PANEL', selections, [], true))).toBe(
          WaveSelectionErrorCode.NoVariableChosen,
        );
        expect(await codeOf(service.checkSelections('RKI_PANEL', [], [], true))).toBe(
          WaveSelectionErrorCode.NoVariableChosen,
        );
        await expect(
          service.checkSelections('RKI_PANEL', [{ fileId: wave2023, variables: ['age'] }], [], true),
        ).resolves.toHaveLength(1);
      });

      it('needs nothing from a data source without Method B, and refuses a selection there', async () => {
        await expect(service.checkSelections('GEMTEX', undefined, undefined, true)).resolves.toBeUndefined();
        expect(
          await codeOf(service.checkSelections('GEMTEX', [{ fileId: wave2024v2, variables: [] }], [], false)),
        ).toBe(WaveSelectionErrorCode.NotMethodB);
      });

      it('reads nothing while a draft holds no selection', async () => {
        dataSourceConfigService.findByKey.mockClear();
        await expect(service.checkSelections('RKI_PANEL', [], undefined, false)).resolves.toBeUndefined();
        expect(dataSourceConfigService.findByKey).not.toHaveBeenCalled();
      });
    });
  },
);
