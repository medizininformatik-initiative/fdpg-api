/**
 * Small wave files in the structure of the RKI Panel's example of 10 December 2026 (Frictionless Data Package v2,
 * FDPG's properties under `metadata_fdpg`). The variables are invented for the tests.
 */
type Json = Record<string, any>;

export const field = (overrides: Json = {}): Json => ({
  name: 'sex',
  type: 'string',
  description: 'Geschlecht',
  missingValues: ['', '-97'],
  constraints: { enum: ['1', '2'] },
  categories: [
    { value: '1', label: 'männlich' },
    { value: '2', label: 'weiblich' },
  ],
  categoriesOrdered: false,
  metadata_fdpg: { subjects: { level_1: 'Alter und Geschlecht', level_2: 'Alter und Geschlecht' } },
  ...overrides,
});

export const ageField = (overrides: Json = {}): Json => ({
  name: 'age',
  type: 'integer',
  description: 'Alter (in vollendeten Lebensjahren)',
  missingValues: [''],
  constraints: { minimum: 18, maximum: 99 },
  metadata_fdpg: { subjects: { level_1: 'Alter und Geschlecht', level_2: 'Alter und Geschlecht' } },
  ...overrides,
});

export const wavePackage = (fields: Json[] = [field(), ageField()], overrides: Json = {}): Json => ({
  $schema: 'https://datapackage.org/profiles/2.0/datapackage.json',
  name: 'panel-test',
  title: 'Panel Test',
  version: '1.0.0',
  description: 'Testdatei',
  resources: [{ name: 'panel-test-data', title: 'Panel Test', type: 'table', data: [], schema: { fields } }],
  ...overrides,
});

/** The same package with a wave id. */
export const wavePackageOf = (wave: string, fields?: Json[], overrides: Json = {}): Json =>
  wavePackage(fields, { metadata_fdpg: { wave }, ...overrides });

export const toBuffer = (json: Json | string): Buffer =>
  Buffer.from(typeof json === 'string' ? json : JSON.stringify(json, null, 2), 'utf8');
