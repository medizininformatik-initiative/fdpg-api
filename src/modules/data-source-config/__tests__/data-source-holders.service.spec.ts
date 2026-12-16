import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { DataHolderSource } from 'src/modules/data-holder/schema/data-holder.schema';
import { Role } from 'src/shared/enums/role.enum';
import { DataSourceChangeAction } from '../enum/data-source-config.enum';
import { DataSourceHoldersService, holderPeopleOf } from '../service/data-source-holders.service';

const FIRST = '65a000000000000000000001';
const SECOND = '65a000000000000000000002';
const THIRD = '65a000000000000000000003';

const holder = (id: string, en: string, extra: Record<string, unknown> = {}) => ({
  _id: id,
  name: { en },
  source: DataHolderSource.Manual,
  ...extra,
});

const ACTOR = { userId: 'u-nora', fullName: 'Nora Admin', username: 'nora', singleKnownRole: Role.DataSourceAdmin };

describe('DataSourceHoldersService (FDPG-57)', () => {
  const chain = (result: unknown) => ({ lean: jest.fn().mockResolvedValue(result) });
  const configModel = { findOne: jest.fn(), updateOne: jest.fn() };
  const dataHolderService = { findByIds: jest.fn(), findAllNames: jest.fn(), findNames: jest.fn() };
  const keycloakService = { getUsersByRole: jest.fn() };
  const service = new DataSourceHoldersService(
    configModel as never,
    dataHolderService as never,
    keycloakService as never,
  );

  const stored = (extra: Record<string, unknown> = {}) => ({
    key: 'GEMTEX',
    shortName: 'GeMTeX',
    firstDataHolderId: FIRST,
    dataHolderIds: [FIRST, SECOND],
    holderPeople: { [SECOND]: ['k-alice'] },
    changes: [],
    ...extra,
  });

  const members = [
    { id: 'k-alice', username: 'alice', firstName: 'Alice', lastName: 'A', attributes: { assignedDataSources: ['GEMTEX'] } },
    { id: 'k-bob', username: 'bob', attributes: { assignedDataSources: ['gemtex;RKI_PANEL'] } },
    { id: 'k-carl', username: 'carl', attributes: { assignedDataSources: ['RKI_PANEL'] } },
  ];

  beforeEach(() => {
    jest.resetAllMocks();
    configModel.findOne.mockReturnValue(chain(stored()));
    configModel.updateOne.mockResolvedValue({ modifiedCount: 1 });
    dataHolderService.findByIds.mockImplementation(async (ids: string[]) =>
      [holder(FIRST, 'Consortium'), holder(SECOND, 'Leipzig'), holder(THIRD, 'Jena')].filter((h) =>
        ids.includes(h._id),
      ),
    );
    dataHolderService.findNames.mockImplementation(
      async (ids: string[]) => new Map(ids.map((id) => [id, { en: `name of ${id}` }])),
    );
    keycloakService.getUsersByRole.mockResolvedValue(members);
  });

  describe('get', () => {
    it('lists the first data holder first, with the people of each, and reads only DataSourceMember accounts', async () => {
      configModel.findOne.mockReturnValue(chain(stored({ dataHolderIds: [SECOND, FIRST] })));

      const page = await service.get('gemtex');

      expect(keycloakService.getUsersByRole).toHaveBeenCalledWith(Role.DataSourceMember);
      expect(page.holders.map((h) => [h._id, h.first])).toEqual([
        [FIRST, true],
        [SECOND, false],
      ]);
      expect(page.holders[1].people).toEqual([expect.objectContaining({ id: 'k-alice', hasAccess: true })]);
      expect(page.peopleUnavailable).toBe(false);
    });

    it('marks a mapped account that lost the role or the key', async () => {
      keycloakService.getUsersByRole.mockResolvedValue([]);
      const page = await service.get('GEMTEX');
      expect(page.holders[1].people).toEqual([{ id: 'k-alice', username: 'k-alice', hasAccess: false }]);
    });

    it('still shows the data holders when Keycloak cannot be read', async () => {
      keycloakService.getUsersByRole.mockRejectedValue(new Error('down'));
      const page = await service.get('GEMTEX');
      expect(page.peopleUnavailable).toBe(true);
      expect(page.holders).toHaveLength(2);
    });

    it('lists the changes newest first', async () => {
      configModel.findOne.mockReturnValue(
        chain(
          stored({
            changes: [
              { at: new Date('2026-12-01'), action: DataSourceChangeAction.First, dataHolderId: FIRST },
              { at: new Date('2026-12-10'), action: DataSourceChangeAction.Added, dataHolderId: SECOND, byName: 'Nora' },
            ],
          }),
        ),
      );
      const page = await service.get('GEMTEX');
      expect(page.changes.map((c) => c.action)).toEqual([DataSourceChangeAction.Added, DataSourceChangeAction.First]);
      expect(page.holders[1]).toEqual(expect.objectContaining({ addedByName: 'Nora' }));
    });

    it('answers 404 for a key without a record', async () => {
      configModel.findOne.mockReturnValue(chain(null));
      await expect(service.get('NOPE')).rejects.toThrow(NotFoundException);
    });
  });

  it('offers the data holders of the shared list the data source does not have', async () => {
    dataHolderService.findAllNames.mockResolvedValue([
      { _id: FIRST, name: { en: 'Consortium' } },
      { _id: THIRD, name: { en: 'Jena' } },
    ]);
    expect(await service.findCandidates('GEMTEX')).toEqual([{ _id: THIRD, name: { en: 'Jena' } }]);
  });

  it('"Assign people" offers the DataSourceMember accounts with the key, sorted by name', async () => {
    const people = await service.findPeople('GEMTEX');
    expect(people.map((p) => p.id)).toEqual(['k-alice', 'k-bob']);
  });

  describe('add', () => {
    it('adds new data holders and logs who added each', async () => {
      await service.add('GEMTEX', [THIRD, SECOND, THIRD], ACTOR);

      const [filter, update] = configModel.updateOne.mock.calls[0];
      expect(filter).toEqual({ key: 'GEMTEX' });
      expect(update.$addToSet).toEqual({ dataHolderIds: { $each: [THIRD] } });
      expect(update.$push.changes.$each).toEqual([
        expect.objectContaining({
          action: DataSourceChangeAction.Added,
          dataHolderId: THIRD,
          dataHolderName: { en: 'Jena' },
          byUserId: 'u-nora',
          byName: 'Nora Admin',
          byRole: Role.DataSourceAdmin,
        }),
      ]);
    });

    it('changes nothing when every data holder is already there', async () => {
      await service.add('GEMTEX', [FIRST, SECOND], ACTOR);
      expect(configModel.updateOne).not.toHaveBeenCalled();
    });

    it('refuses an id that is not in the shared list', async () => {
      await expect(service.add('GEMTEX', ['65a0000000000000000000ff'], ACTOR)).rejects.toThrow(BadRequestException);
      expect(configModel.updateOne).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('refuses the first data holder with 409', async () => {
      await expect(service.remove('GEMTEX', FIRST, ACTOR)).rejects.toThrow(ConflictException);
      expect(configModel.updateOne).not.toHaveBeenCalled();
    });

    it('answers 404 for a data holder the data source does not have, or a malformed id', async () => {
      await expect(service.remove('GEMTEX', THIRD, ACTOR)).rejects.toThrow(NotFoundException);
      await expect(service.remove('GEMTEX', '$where', ACTOR)).rejects.toThrow(NotFoundException);
    });

    it('removes a further data holder with its people mapping and logs the people who lost it', async () => {
      await service.remove('GEMTEX', SECOND, ACTOR);

      const [filter, update] = configModel.updateOne.mock.calls[0];
      expect(filter).toEqual({ key: 'GEMTEX', dataHolderIds: SECOND, firstDataHolderId: { $ne: SECOND } });
      expect(update.$pull).toEqual({ dataHolderIds: SECOND });
      expect(update.$unset).toEqual({ [`holderPeople.${SECOND}`]: 1 });
      expect(update.$push.changes).toEqual(
        expect.objectContaining({
          action: DataSourceChangeAction.Removed,
          dataHolderId: SECOND,
          peopleRemoved: [{ id: 'k-alice', name: 'Alice A' }],
        }),
      );
    });

    it('answers 409 when the record changed meanwhile', async () => {
      configModel.updateOne.mockResolvedValue({ modifiedCount: 0 });
      await expect(service.remove('GEMTEX', SECOND, ACTOR)).rejects.toThrow(ConflictException);
    });
  });

  describe('setPeople', () => {
    it('maps DataSourceMember accounts with the key and logs who was added and removed', async () => {
      await service.setPeople('GEMTEX', SECOND, ['k-bob'], ACTOR);

      const [filter, update] = configModel.updateOne.mock.calls[0];
      expect(filter).toEqual({ key: 'GEMTEX', dataHolderIds: SECOND });
      expect(update.$set).toEqual({ [`holderPeople.${SECOND}`]: ['k-bob'] });
      expect(update.$push.changes).toEqual(
        expect.objectContaining({
          action: DataSourceChangeAction.People,
          peopleAdded: [{ id: 'k-bob', name: 'bob' }],
          peopleRemoved: [{ id: 'k-alice', name: 'Alice A' }],
        }),
      );
    });

    it('refuses an account without the key, or without the role DataSourceMember', async () => {
      await expect(service.setPeople('GEMTEX', SECOND, ['k-alice', 'k-carl'], ACTOR)).rejects.toThrow(
        BadRequestException,
      );
      await expect(service.setPeople('GEMTEX', SECOND, ['k-admin'], ACTOR)).rejects.toThrow(BadRequestException);
      expect(configModel.updateOne).not.toHaveBeenCalled();
    });

    it('keeps an account mapped earlier that lost its access, so a save does not fail on it', async () => {
      keycloakService.getUsersByRole.mockResolvedValue([members[1]]);
      await service.setPeople('GEMTEX', SECOND, ['k-alice', 'k-bob'], ACTOR);
      expect(configModel.updateOne.mock.calls[0][1].$set).toEqual({ [`holderPeople.${SECOND}`]: ['k-alice', 'k-bob'] });
    });

    it('changes nothing and logs nothing when the people stay the same', async () => {
      await service.setPeople('GEMTEX', SECOND, ['k-alice'], ACTOR);
      expect(configModel.updateOne).not.toHaveBeenCalled();
      expect(keycloakService.getUsersByRole).toHaveBeenCalledTimes(1);
    });

    it('answers 404 for a data holder the data source does not have', async () => {
      await expect(service.setPeople('GEMTEX', THIRD, ['k-bob'], ACTOR)).rejects.toThrow(NotFoundException);
    });
  });

  it('reads the people mapping from a lean object and from a document Map', () => {
    expect(holderPeopleOf({ holderPeople: { a: ['x'] } })).toEqual({ a: ['x'] });
    expect(holderPeopleOf({ holderPeople: new Map([['a', ['x']]]) as never })).toEqual({ a: ['x'] });
    expect(holderPeopleOf({})).toEqual({});
  });
});
