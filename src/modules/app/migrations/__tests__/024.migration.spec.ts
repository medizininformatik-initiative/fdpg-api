import { Migration024, OLD_PROJECT_ABBREVIATION_INDEX } from '../024.migration';
import { PROJECT_ABBREVIATION_INDEX } from '../../../proposal/schema/proposal.schema';

describe('Migration024', () => {
  const makeCollection = (indexNames: string[]) => ({
    indexes: jest.fn().mockResolvedValue(indexNames.map((name) => ({ name }))),
    dropIndex: jest.fn().mockResolvedValue(undefined),
    createIndex: jest.fn().mockResolvedValue(PROJECT_ABBREVIATION_INDEX.options.name),
  });

  const run = async (collection: ReturnType<typeof makeCollection>) => {
    const migration = new Migration024({ collection } as any);
    await migration.up();
  };

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('drops the old unique index and makes the partial one', async () => {
    const collection = makeCollection(['_id_', OLD_PROJECT_ABBREVIATION_INDEX]);

    await run(collection);

    expect(collection.dropIndex).toHaveBeenCalledWith(OLD_PROJECT_ABBREVIATION_INDEX);
    expect(collection.createIndex).toHaveBeenCalledWith(
      { projectAbbreviation: 1 },
      {
        name: 'projectAbbreviation_unique_when_set',
        unique: true,
        partialFilterExpression: { projectAbbreviation: { $gt: '' } },
      },
    );
  });

  it('only makes the partial index when the old one is gone (second run, fresh database)', async () => {
    const collection = makeCollection(['_id_', PROJECT_ABBREVIATION_INDEX.options.name]);

    await run(collection);

    expect(collection.dropIndex).not.toHaveBeenCalled();
    expect(collection.createIndex).toHaveBeenCalledTimes(1);
  });

  it('passes an error on, so the migration is not marked as done', async () => {
    const collection = makeCollection([OLD_PROJECT_ABBREVIATION_INDEX]);
    collection.dropIndex.mockRejectedValue(new Error('not allowed'));

    await expect(run(collection)).rejects.toThrow('not allowed');
    expect(collection.createIndex).not.toHaveBeenCalled();
  });

  it('changes nothing on the way down', async () => {
    const collection = makeCollection([PROJECT_ABBREVIATION_INDEX.options.name]);
    await new Migration024({ collection } as any).down();
    expect(collection.dropIndex).not.toHaveBeenCalled();
    expect(collection.createIndex).not.toHaveBeenCalled();
  });
});
