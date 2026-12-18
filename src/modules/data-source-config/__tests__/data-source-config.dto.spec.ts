import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSourceConfigCreateDto, DataSourceConfigUpdateDto } from '../dto/data-source-config.dto';
import { VariableMethod } from '../enum/data-source-config.enum';

/** N1, Jira FDPG-26: "Fields filled in from the Hub accept any length". FDPG's own short fields keep their limits. */
describe('Data source names and descriptions from the Hub (N1)', () => {
  const long = 'x'.repeat(50_000);
  const create = (overrides: Record<string, unknown> = {}) =>
    plainToInstance(DataSourceConfigCreateDto, {
      key: 'GEMTEX',
      shortName: 'GeMTeX',
      name: { en: long, de: long },
      description: { en: long, de: long },
      variableMethod: VariableMethod.A,
      firstDataHolderId: '65a000000000000000000001',
      ...overrides,
    });

  it('accepts names and descriptions far longer than 10,000 characters', async () => {
    expect(await validate(create())).toEqual([]);
    expect(
      await validate(plainToInstance(DataSourceConfigUpdateDto, { name: { en: long }, description: { de: long } })),
    ).toEqual([]);
  });

  it('keeps the limit of the short name', async () => {
    const errors = await validate(create({ shortName: 'x'.repeat(21) }));
    expect(errors.map((error) => error.property)).toEqual(['shortName']);
  });

  it('still refuses a name that is not text', async () => {
    const errors = await validate(create({ name: { en: 42 } }));
    expect(errors.map((error) => error.property)).toEqual(['name']);
  });
});
