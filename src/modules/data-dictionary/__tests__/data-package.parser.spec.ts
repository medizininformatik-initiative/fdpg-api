import { ProblemCode, ProblemLevel } from '../enum/data-dictionary.enum';
import { parseWavePackage } from '../import/data-package.parser';
import { ageField, field, toBuffer, wavePackage, wavePackageOf } from './wave-package.fixture';

const codes = (json: Parameters<typeof toBuffer>[0]) =>
  parseWavePackage(toBuffer(json)).problems.map((problem) => `${problem.level}:${problem.code}`);

const only = (json: Parameters<typeof toBuffer>[0], code: ProblemCode, level = ProblemLevel.Error) => {
  const { problems } = parseWavePackage(toBuffer(json));
  expect(problems.map((problem) => problem.code)).toEqual([code]);
  expect(problems[0].level).toBe(level);
  return problems[0];
};

describe('parseWavePackage', () => {
  describe('a valid file', () => {
    it('reads a file without a wave id with no problem, as RKI example structure', () => {
      const parsed = parseWavePackage(toBuffer(wavePackage()));

      expect(parsed.problems).toEqual([]);
      expect(parsed.readable).toBe(true);
      expect(parsed.wave).toBeNull();
      expect(parsed.version).toBe('1.0.0');
      expect(parsed.packageName).toBe('panel-test');
      expect(parsed.packageTitle).toBe('Panel Test');
      expect(parsed.packageDescription).toBe('Testdatei');
      expect(parsed.extra).toEqual({
        package: { $schema: 'https://datapackage.org/profiles/2.0/datapackage.json' },
        resources: [{ name: 'panel-test-data', title: 'Panel Test', type: 'table' }],
      });
    });

    it('stores each variable in the model, codes and missing values exactly as given', () => {
      const [sex, age] = parseWavePackage(toBuffer(wavePackage())).variables;

      expect(sex).toEqual({
        name: 'sex',
        title: undefined,
        description: 'Geschlecht',
        text: 'Geschlecht',
        type: 'string',
        categories: [
          { value: '1', label: 'männlich' },
          { value: '2', label: 'weiblich' },
        ],
        categoriesOrdered: false,
        allowedCodes: ['1', '2'],
        minimum: undefined,
        maximum: undefined,
        missingValues: ['', '-97'],
        level1: 'Alter und Geschlecht',
        level2: 'Alter und Geschlecht',
        instrument: undefined,
        questionnaires: undefined,
        derivedFrom: undefined,
        extra: undefined,
      });
      expect(age).toMatchObject({ name: 'age', type: 'integer', minimum: 18, maximum: 99, allowedCodes: undefined });
    });

    it('reads the wave id, questionnaire, instrument and derived_from (a name or a list)', () => {
      const parsed = parseWavePackage(
        toBuffer(
          wavePackageOf('2024', [
            ageField(),
            field({
              name: 'age5',
              metadata_fdpg: {
                subjects: { level_1: 'Alter', level_2: 'Gruppen' },
                questionnaire: 'SD',
                survey_instrument: 'GAD-7',
                derived_from: 'age',
              },
            }),
            field({
              name: 'agesex',
              metadata_fdpg: { subjects: { level_1: 'Alter' }, derived_from: ['age', 'age5'] },
            }),
          ]),
        ),
      );

      expect(parsed.wave).toBe('2024');
      expect(parsed.variables[1]).toMatchObject({ questionnaires: ['SD'], instrument: 'GAD-7', derivedFrom: ['age'] });
      expect(parsed.variables[2].derivedFrom).toEqual(['age', 'age5']);
      expect(parsed.problems.map((problem) => problem.code)).toEqual([ProblemCode.NoLevel2]);
    });

    it('reads the questionnaire as a list: one or more, the core variables all five (TMF/RKI, 14 December 2026)', () => {
      const level = { subjects: { level_1: 'Alter', level_2: 'Alter' } };
      const parsed = parseWavePackage(
        toBuffer(
          wavePackageOf('2024', [
            field({ name: 'KHchronbeh1', metadata_fdpg: { ...level, questionnaire: ['A'] } }),
            field({ name: 'twice', metadata_fdpg: { ...level, questionnaire: ['A', 'B', 'A'] } }),
            field({ name: 'sex', metadata_fdpg: { ...level, questionnaire: ['A', 'B', 'C', 'D', 'SD'] } }),
            field({ name: 'empty', metadata_fdpg: { ...level, questionnaire: [] } }),
            field({ name: 'blank', metadata_fdpg: { ...level, questionnaire: ' ' } }),
          ]),
        ),
      );

      expect(parsed.variables.map((variable) => variable.questionnaires)).toEqual([
        ['A'],
        ['A', 'B'],
        ['A', 'B', 'C', 'D', 'SD'],
        undefined,
        undefined,
      ]);
      expect(parsed.variables.slice(0, 4).every((variable) => variable.extra === undefined)).toBe(true);
      expect(parsed.variables[4].extra).toEqual({ metadata_fdpg: { questionnaire: ' ' } });
      expect(parsed.problems).toEqual([]);
    });

    it('drops the spaces around a questionnaire name, then the repeats', () => {
      const level = { subjects: { level_1: 'A', level_2: 'B' } };
      const parsed = parseWavePackage(
        toBuffer(
          wavePackage([
            field({ metadata_fdpg: { ...level, questionnaire: [' SD', 'A ', 'SD'] } }),
            ageField({ metadata_fdpg: { ...level, questionnaire: ' C ' } }),
          ]),
        ),
      );

      expect(parsed.variables.map((variable) => variable.questionnaires)).toEqual([['SD', 'A'], ['C']]);
      expect(parsed.variables.every((variable) => variable.extra === undefined)).toBe(true);
      expect(parsed.problems).toEqual([]);
    });

    it('keeps the questionnaire as received when an entry is not a name', () => {
      const [variable] = parseWavePackage(
        toBuffer(
          wavePackage([
            field({ metadata_fdpg: { subjects: { level_1: 'A', level_2: 'B' }, questionnaire: ['A', 2, null] } }),
            ageField(),
          ]),
        ),
      ).variables;

      expect(variable.questionnaires).toEqual(['A', '2']);
      expect(variable.extra).toMatchObject({ metadata_fdpg: { questionnaire: ['A', 2, null] } });
    });

    it('keeps derived_from as received when an entry is not a name', () => {
      const [variable] = parseWavePackage(
        toBuffer(
          wavePackage([
            field({ metadata_fdpg: { subjects: { level_1: 'A', level_2: 'B' }, derived_from: ['age', 7, null] } }),
            ageField(),
          ]),
        ),
      ).variables;

      expect(variable.derivedFrom).toEqual(['age', '7']);
      expect(variable.extra).toMatchObject({ metadata_fdpg: { derived_from: ['age', 7, null] } });
    });

    it('reads a numeric wave id as text and an empty one as none', () => {
      expect(parseWavePackage(toBuffer(wavePackage(undefined, { metadata_fdpg: { wave: 2024 } }))).wave).toBe('2024');
      expect(parseWavePackage(toBuffer(wavePackage(undefined, { metadata_fdpg: { wave: ' ' } }))).wave).toBeNull();
    });

    it('shows the title when there is one, else the description', () => {
      const [variable] = parseWavePackage(
        toBuffer(wavePackage([field({ title: 'Geschlecht (Titel)', description: 'Beschreibung' })])),
      ).variables;
      expect(variable).toMatchObject({ text: 'Geschlecht (Titel)', description: 'Beschreibung' });
    });

    it('reads missing values as plain values or as value and label pairs, without a label being an error', () => {
      const pairs = [{ value: '-97', label: 'weiß nicht' }, { value: '-99' }];
      const parsed = parseWavePackage(toBuffer(wavePackage([field({ missingValues: pairs })])));
      expect(parsed.problems).toEqual([]);
      expect(parsed.variables[0].missingValues).toEqual(pairs);
    });

    it("takes the schema's missing values for a field that has none", () => {
      const json = wavePackage([field({ missingValues: undefined })]);
      json.resources[0].schema.missingValues = ['', '-99'];
      const parsed = parseWavePackage(toBuffer(json));
      expect(parsed.variables[0].missingValues).toEqual(['', '-99']);
      expect(parsed.extra.resources[0].schema).toEqual({ missingValues: ['', '-99'] });
    });

    it('reads the variables of every resource', () => {
      const json = wavePackage([field()]);
      json.resources.push({ name: 'second', schema: { fields: [ageField()] } });
      json.resources.push({ name: 'codebook', path: 'codebook.pdf' });
      expect(parseWavePackage(toBuffer(json)).variables.map((variable) => variable.name)).toEqual(['sex', 'age']);
    });

    it('does not check limits on a numeric variable that has none', () => {
      expect(codes(wavePackage([ageField({ constraints: undefined })]))).toEqual([]);
    });

    it('accepts a field without a type (Frictionless reads it as any)', () => {
      expect(codes(wavePackage([field({ type: undefined })]))).toEqual([]);
    });

    it('accepts a byte-order mark', () => {
      expect(parseWavePackage(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), toBuffer(wavePackage())])).readable).toBe(
        true,
      );
    });

    it('accepts limits of each type that has them, given as JSON values or text', () => {
      const typed = (name: string, type: string, minimum: unknown, maximum: unknown) =>
        field({ name, type, constraints: { minimum, maximum }, categories: undefined, categoriesOrdered: undefined });
      expect(
        codes(
          wavePackage([
            typed('i', 'integer', '1', 5),
            typed('n', 'number', 0.5, '7.5'),
            typed('d', 'date', '2024-01-01', '2024-12-31'),
            typed('dt', 'datetime', '2024-01-01T00:00:00Z', '2024-01-02T00:00:00Z'),
            typed('t', 'time', '08:00', '18:00:30'),
            typed('y', 'year', 2000, 2024),
            typed('ym', 'yearmonth', '2024-01', '2024-12'),
            typed('du', 'duration', 'P1D', 'PT2H'),
          ]),
        ),
      ).toEqual([]);
    });
  });

  describe('errors', () => {
    it('INVALID_JSON with line and column; the file is unreadable', () => {
      const parsed = parseWavePackage(toBuffer('{\n  "name": "x",\n  "resources": [\n}'));
      expect(parsed.readable).toBe(false);
      expect(parsed.problems).toHaveLength(1);
      expect(parsed.problems[0]).toMatchObject({ level: ProblemLevel.Error, code: ProblemCode.InvalidJson });
      expect(parsed.problems[0].params).toMatchObject({ line: 4, column: 1 });
    });

    it('NOT_A_DATA_PACKAGE: no resources list, or not an object at all', () => {
      expect(parseWavePackage(toBuffer({ name: 'x' }))).toMatchObject({
        readable: false,
        problems: [{ code: ProblemCode.NotADataPackage, path: 'resources' }],
      });
      expect(parseWavePackage(toBuffer('[1, 2]')).problems[0].code).toBe(ProblemCode.NotADataPackage);
    });

    it('NOT_A_DATA_PACKAGE: a schema that is not inline, or a resource that is not an object', () => {
      const json = wavePackage([field()]);
      json.resources.push({ name: 'external', schema: 'schema.json' });
      json.resources.push('text');
      const problems = parseWavePackage(toBuffer(json)).problems;
      expect(problems.map((problem) => [problem.code, problem.path])).toEqual([
        [ProblemCode.NotADataPackage, 'resources[1].schema'],
        [ProblemCode.NotADataPackage, 'resources[2]'],
      ]);
    });

    it('NO_VARIABLES', () => {
      only(wavePackage([]), ProblemCode.NoVariables);
    });

    it('FIELD_WITHOUT_NAME', () => {
      expect(only(wavePackage([field(), { type: 'string' }]), ProblemCode.FieldWithoutName).path).toBe(
        'resources[0].schema.fields[1]',
      );
    });

    it('NO_VERSION', () => {
      only(wavePackage(undefined, { version: undefined }), ProblemCode.NoVersion);
    });

    it('DUPLICATE_NAME, with the place of both', () => {
      const problem = only(wavePackage([field(), ageField(), field()]), ProblemCode.DuplicateName);
      expect(problem).toMatchObject({
        variable: 'sex',
        path: 'resources[0].schema.fields[2].name',
        params: { firstPath: 'resources[0].schema.fields[0].name' },
      });
    });

    it('DUPLICATE_NAME also for names that differ only by surrounding spaces', () => {
      const problem = only(wavePackage([field(), ageField(), field({ name: ' sex ' })]), ProblemCode.DuplicateName);
      expect(problem).toMatchObject({ variable: 'sex', params: { firstPath: 'resources[0].schema.fields[0].name' } });
    });

    it('stores a name and its derived-from names without surrounding spaces (S11)', () => {
      const parsed = parseWavePackage(
        toBuffer(
          wavePackage([
            field({ name: ' sex ' }),
            ageField({ metadata_fdpg: { ...ageField().metadata_fdpg, derived_from: [' sex '] } }),
          ]),
        ),
      );
      expect(parsed.problems).toEqual([]);
      expect(parsed.variables.map((variable) => variable.name)).toEqual(['sex', 'age']);
      expect(parsed.variables[1].derivedFrom).toEqual(['sex']);
    });

    it('UNKNOWN_TYPE', () => {
      expect(only(wavePackage([field({ type: 'text' })]), ProblemCode.UnknownType)).toMatchObject({
        variable: 'sex',
        path: 'resources[0].schema.fields[0].type',
        params: { type: 'text' },
      });
    });

    it('LIMIT_DOES_NOT_FIT_TYPE: a limit of another type, or on a type without limits', () => {
      expect(
        only(wavePackage([ageField({ constraints: { minimum: 'achtzehn' } })]), ProblemCode.LimitDoesNotFitType),
      ).toMatchObject({ path: 'resources[0].schema.fields[0].constraints.minimum', params: { type: 'integer' } });
      only(wavePackage([ageField({ constraints: { maximum: 9.5 } })]), ProblemCode.LimitDoesNotFitType);
      only(
        wavePackage([ageField({ type: 'date', constraints: { minimum: '2024-13-45' } })]),
        ProblemCode.LimitDoesNotFitType,
      );
      only(wavePackage([field({ constraints: { enum: ['1', '2'], minimum: 1 } })]), ProblemCode.LimitDoesNotFitType);
      expect(codes(wavePackage([ageField({ type: undefined })]))).toEqual([
        `${ProblemLevel.Error}:${ProblemCode.LimitDoesNotFitType}`,
        `${ProblemLevel.Error}:${ProblemCode.LimitDoesNotFitType}`,
      ]);
    });

    it('MINIMUM_ABOVE_MAXIMUM, for numbers and dates', () => {
      only(wavePackage([ageField({ constraints: { minimum: 99, maximum: 18 } })]), ProblemCode.MinimumAboveMaximum);
      only(
        wavePackage([ageField({ type: 'date', constraints: { minimum: '2024-12-31', maximum: '2024-01-01' } })]),
        ProblemCode.MinimumAboveMaximum,
      );
    });

    it('CATEGORY_INCOMPLETE: a category without a value or a label', () => {
      const problems = parseWavePackage(
        toBuffer(
          wavePackage([
            field({ categories: [{ value: '1' }, { label: 'weiblich' }, '3', { value: '2', label: ' ' }] }),
            field({ name: 'other', categories: 'männlich, weiblich' }),
          ]),
        ),
      ).problems;
      expect(problems.map((problem) => [problem.code, problem.path])).toEqual([
        [ProblemCode.CategoryIncomplete, 'resources[0].schema.fields[0].categories[0]'],
        [ProblemCode.CategoryIncomplete, 'resources[0].schema.fields[0].categories[1]'],
        [ProblemCode.CategoryIncomplete, 'resources[0].schema.fields[0].categories[2]'],
        [ProblemCode.CategoryIncomplete, 'resources[0].schema.fields[0].categories[3]'],
        [ProblemCode.CategoryIncomplete, 'resources[0].schema.fields[1].categories'],
      ]);
    });

    it('CATEGORY_NOT_IN_ENUM when both are given, comparing codes as text', () => {
      expect(only(wavePackage([field({ constraints: { enum: ['1'] } })]), ProblemCode.CategoryNotInEnum)).toMatchObject(
        { path: 'resources[0].schema.fields[0].categories[1].value', params: { value: '2' } },
      );
      expect(codes(wavePackage([field({ constraints: { enum: [1, 2] } })]))).toEqual([]);
      expect(codes(wavePackage([field({ constraints: undefined })]))).toEqual([]);
    });

    it('NO_LEVEL_1, also without metadata_fdpg', () => {
      expect(
        only(
          wavePackage([field({ metadata_fdpg: { subjects: { level_1: '', level_2: 'Thema' } } })]),
          ProblemCode.NoLevel1,
        ).path,
      ).toBe('resources[0].schema.fields[0].metadata_fdpg.subjects.level_1');
      expect(codes(wavePackage([field({ metadata_fdpg: undefined })]))).toEqual([
        `${ProblemLevel.Error}:${ProblemCode.NoLevel1}`,
        `${ProblemLevel.Warning}:${ProblemCode.NoLevel2}`,
      ]);
    });
  });

  describe('warnings', () => {
    it('NO_LEVEL_2', () => {
      only(
        wavePackage([field({ metadata_fdpg: { subjects: { level_1: 'Kapitel' } } })]),
        ProblemCode.NoLevel2,
        ProblemLevel.Warning,
      );
    });

    it('DERIVED_FROM_UNKNOWN: an original that is not in the file', () => {
      expect(
        only(
          wavePackage([field({ metadata_fdpg: { subjects: { level_1: 'A', level_2: 'B' }, derived_from: ['gone'] } })]),
          ProblemCode.DerivedFromUnknown,
          ProblemLevel.Warning,
        ),
      ).toMatchObject({ variable: 'sex', params: { original: 'gone' } });
    });

    it('UNKNOWN_PROPERTY: reported in its place and kept as received', () => {
      const json = wavePackage([
        field({
          creator: 'RKI',
          constraints: { enum: ['1', '2'], pattern: '^[12]$', strange: true },
          metadata_fdpg: { subjects: { level_1: 'A', level_2: 'B', level_3: 'C' }, KeepPUF: 1 },
        }),
      ]);
      json.publisher = 'RKI';
      json.metadata_fdpg = { wave: '2024', round: 2 };
      json.resources[0].owner = 'x';
      const parsed = parseWavePackage(toBuffer(json));

      expect(parsed.problems.every((problem) => problem.level === ProblemLevel.Warning)).toBe(true);
      expect(parsed.problems.map((problem) => problem.path)).toEqual([
        'publisher',
        'metadata_fdpg.round',
        'resources[0].owner',
        'resources[0].schema.fields[0].creator',
        'resources[0].schema.fields[0].constraints.strange',
        'resources[0].schema.fields[0].metadata_fdpg.KeepPUF',
        'resources[0].schema.fields[0].metadata_fdpg.subjects.level_3',
      ]);
      expect(parsed.variables[0].extra).toEqual({
        creator: 'RKI',
        constraints: { pattern: '^[12]$', strange: true },
        metadata_fdpg: { KeepPUF: 1, subjects: { level_3: 'C' } },
      });
      expect(parsed.extra.package).toMatchObject({ publisher: 'RKI', metadata_fdpg: { round: 2 } });
      expect(parsed.extra.resources[0]).toMatchObject({ owner: 'x' });
    });

    it('keeps a modelled property whose value it cannot use', () => {
      const [variable] = parseWavePackage(
        toBuffer(wavePackage([field({ title: null, categoriesOrdered: 'ja' })])),
      ).variables;
      expect(variable.extra).toEqual({ title: null, categoriesOrdered: 'ja' });
    });
  });
});
