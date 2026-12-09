import { BadRequestException } from '@nestjs/common';
import { DataHolderService } from '../data-holder.service';
import { DataHolderSource } from '../schema/data-holder.schema';

describe('DataHolderService', () => {
  const model = {
    find: jest.fn(),
    create: jest.fn(),
    exists: jest.fn(),
  };
  const service = new DataHolderService(model as never);

  beforeEach(() => {
    jest.resetAllMocks();
    model.create.mockImplementation(async (doc) => ({ toObject: () => ({ _id: 'abc', ...doc }) }));
  });

  it('adds a data holder by hand with trimmed names', async () => {
    const result = await service.create({ name: { de: ' Uniklinik ', en: ' University hospital ' } });
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: { de: 'Uniklinik', en: 'University hospital' },
        source: DataHolderSource.Manual,
      }),
    );
    expect(result._id).toBe('abc');
  });

  it('refuses a data holder without a name', async () => {
    await expect(service.create({ name: { de: '', en: ' ' } })).rejects.toThrow(BadRequestException);
  });

  it('says an invalid id is not in the list without asking the database', async () => {
    await expect(service.exists('not-an-id')).resolves.toBe(false);
    expect(model.exists).not.toHaveBeenCalled();
  });

  it('asks the database for a valid id', async () => {
    model.exists.mockResolvedValue({ _id: '65a000000000000000000001' });
    await expect(service.exists('65a000000000000000000001')).resolves.toBe(true);
  });
});
