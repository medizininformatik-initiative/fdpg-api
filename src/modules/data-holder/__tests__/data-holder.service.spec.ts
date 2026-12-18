import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataHolderService } from '../data-holder.service';
import { DataHolderSource } from '../schema/data-holder.schema';

describe('DataHolderService', () => {
  /** A mongoose query whose `lean()` resolves to the value. */
  const lean = (value: unknown) => ({ sort: () => lean(value), lean: async () => value });

  const model = {
    find: jest.fn(),
    findOne: jest.fn(),
    create: jest.fn(),
    exists: jest.fn(),
    deleteOne: jest.fn(),
  };
  const configModel = { find: jest.fn() };
  const hubRecordModel = { find: jest.fn(), findOne: jest.fn() };
  const service = new DataHolderService(model as never, configModel as never, hubRecordModel as never);

  const ID = '65a000000000000000000001';
  const OTHER = '65a000000000000000000002';

  beforeEach(() => {
    jest.resetAllMocks();
    model.create.mockImplementation(async (doc) => ({ toObject: () => ({ _id: 'abc', ...doc }) }));
    model.findOne.mockReturnValue(lean(null));
    configModel.find.mockReturnValue(lean([]));
    hubRecordModel.find.mockReturnValue(lean([]));
  });

  describe('create', () => {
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

    it('refuses the source IMPORT: imported data holders come only from the import route (N3)', async () => {
      await expect(service.create({ name: { en: 'X' }, source: DataHolderSource.Import })).rejects.toThrow(
        'POST /data-holders/import',
      );
      expect(model.create).not.toHaveBeenCalled();
    });

    it('refuses a data holder without a name', async () => {
      await expect(service.create({ name: { de: '', en: ' ' } })).rejects.toThrow(BadRequestException);
    });

    it('refuses a name already in the list when added by hand', async () => {
      model.findOne.mockReturnValue(lean({ _id: ID, name: { en: 'University hospital' } }));

      await expect(service.create({ name: { en: 'university HOSPITAL' } })).rejects.toThrow(ConflictException);
      expect(model.create).not.toHaveBeenCalled();
    });

    it('matches names literally, so special characters cannot widen the search', async () => {
      await service.create({ name: { en: 'Clinic (North).*' } });

      const filter = model.findOne.mock.calls[0][0];
      const pattern: RegExp = filter.$or[0]['name.en'].$in[0];
      expect(pattern.test('Clinic (North).*')).toBe(true);
      expect(pattern.test('Clinic (North) anything')).toBe(false);
    });

    describe('taken over from a Hub contributor', () => {
      const takeOver = (name: string, hubExternalIdentifier = 'HUB-1') =>
        service.create({
          name: { en: name, de: name },
          source: DataHolderSource.HubContributor,
          hubExternalIdentifier,
        });

      beforeEach(() => {
        hubRecordModel.findOne.mockReturnValue(
          lean({ contributorOrganisations: [{ name: 'German Institute of Human Nutrition', role: 'Sponsor' }] }),
        );
      });

      it('adds a contributor of the record with the record as its source', async () => {
        await takeOver('German Institute of Human Nutrition');

        expect(model.create).toHaveBeenCalledWith(
          expect.objectContaining({ source: DataHolderSource.HubContributor, hubExternalIdentifier: 'HUB-1' }),
        );
      });

      it('returns the existing entry when the list already has the organisation', async () => {
        model.findOne.mockReturnValue(lean({ _id: ID, name: { en: 'German Institute of Human Nutrition' } }));

        const result = await takeOver('German Institute of Human Nutrition');

        expect(result._id).toBe(ID);
        expect(model.create).not.toHaveBeenCalled();
      });

      it('refuses an organisation that is not a contributor of the record', async () => {
        await expect(takeOver('Somebody else')).rejects.toThrow(BadRequestException);
      });

      it('refuses a missing or unknown record', async () => {
        await expect(takeOver('German Institute of Human Nutrition', '')).rejects.toThrow(BadRequestException);

        hubRecordModel.findOne.mockReturnValue(lean(null));
        await expect(takeOver('German Institute of Human Nutrition')).rejects.toThrow(BadRequestException);
      });
    });
  });

  describe('findAll with "Used by"', () => {
    it('lists the data sources and the approved records still waiting for their data source', async () => {
      model.find.mockReturnValue(
        lean([
          { _id: ID, name: { en: 'A' } },
          { _id: OTHER, name: { en: 'B' } },
        ]),
      );
      configModel.find.mockReturnValue(
        lean([{ key: 'GEMTEX', firstDataHolderId: ID, dataHolderIds: [ID], hubExternalIdentifier: 'HUB-1' }]),
      );
      hubRecordModel.find.mockReturnValue(
        lean([
          { externalIdentifier: 'HUB-1', dataHolderIds: [OTHER] },
          { externalIdentifier: 'HUB-2', dataHolderIds: [ID, ID] },
        ]),
      );

      const [a, b] = await service.findAll();

      expect(a.usedBy).toEqual({ dataSourceKeys: ['GEMTEX'], hubRecords: ['HUB-2'] });
      // HUB-1 has its data source, so its own choice no longer counts
      expect(b.usedBy).toEqual({ dataSourceKeys: [], hubRecords: [] });
    });
  });

  describe('remove', () => {
    it('removes a data holder nothing uses', async () => {
      model.exists.mockResolvedValue({ _id: ID });

      await service.remove(ID);

      expect(model.deleteOne).toHaveBeenCalledWith({ _id: ID });
    });

    it('refuses a data holder a data source uses', async () => {
      model.exists.mockResolvedValue({ _id: ID });
      configModel.find.mockReturnValue(lean([{ key: 'GEMTEX', firstDataHolderId: ID, dataHolderIds: [] }]));

      await expect(service.remove(ID)).rejects.toThrow(ConflictException);
      expect(model.deleteOne).not.toHaveBeenCalled();
    });

    it('refuses a data holder an approved record waiting for its data source uses', async () => {
      model.exists.mockResolvedValue({ _id: ID });
      hubRecordModel.find.mockReturnValue(lean([{ externalIdentifier: 'HUB-2', dataHolderIds: [ID] }]));

      await expect(service.remove(ID)).rejects.toThrow(ConflictException);
    });

    it('answers 404 for an unknown or invalid id', async () => {
      model.exists.mockResolvedValue(null);
      await expect(service.remove(ID)).rejects.toThrow(NotFoundException);
      await expect(service.remove('not-an-id')).rejects.toThrow(NotFoundException);
    });
  });

  describe('exists', () => {
    it('says an invalid id is not in the list without asking the database', async () => {
      await expect(service.exists('not-an-id')).resolves.toBe(false);
      expect(model.exists).not.toHaveBeenCalled();
    });

    it('asks the database for a valid id', async () => {
      model.exists.mockResolvedValue({ _id: ID });
      await expect(service.exists(ID)).resolves.toBe(true);
    });
  });
});
