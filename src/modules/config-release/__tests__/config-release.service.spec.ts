import { NotFoundException } from '@nestjs/common';
import { ConfigReleaseService } from '../config-release.service';
import { ConfigReleaseStatus } from '../enum/config-release.enum';

describe('ConfigReleaseService', () => {
  const query = (result: unknown) => ({
    sort: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(result),
  });
  const model = { find: jest.fn(), findById: jest.fn() };
  const service = new ConfigReleaseService(model as never);

  beforeEach(() => jest.resetAllMocks());

  it('filters by status and by the upper-case key, oldest first', async () => {
    const found = query([{ _id: 'r1', dataSourceKey: 'GEMTEX', status: ConfigReleaseStatus.Pending }]);
    model.find.mockReturnValue(found);
    const result = await service.findAll({ status: ConfigReleaseStatus.Pending, source: ' gemtex ' });
    expect(model.find).toHaveBeenCalledWith({ status: ConfigReleaseStatus.Pending, dataSourceKey: 'GEMTEX' });
    expect(found.sort).toHaveBeenCalledWith({ requestedAt: 1 });
    expect(result[0]._id).toBe('r1');
  });

  it('lists every request without a filter', async () => {
    model.find.mockReturnValue(query([]));
    await service.findAll();
    expect(model.find).toHaveBeenCalledWith({});
  });

  it('answers 404 for an id that is not an object id, without asking the database', async () => {
    await expect(service.findById('nope')).rejects.toThrow(NotFoundException);
    expect(model.findById).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown id', async () => {
    model.findById.mockReturnValue(query(null));
    await expect(service.findById('65a000000000000000000001')).rejects.toThrow(NotFoundException);
  });
});
