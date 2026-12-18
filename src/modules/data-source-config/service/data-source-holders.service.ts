import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { DataHolderService } from 'src/modules/data-holder/data-holder.service';
import { DataHolder } from 'src/modules/data-holder/schema/data-holder.schema';
import { KeycloakService } from 'src/modules/user/keycloak.service';
import { IGetKeycloakUser } from 'src/modules/user/types/keycloak-user.interface';
import { normalizeDataSourceKey, parseAssignedDataSources } from 'src/shared/constants/data-source-key.constants';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import {
  DataSourceChangeDto,
  DataSourceHolderDto,
  DataSourceHoldersDto,
  HolderCandidateDto,
  HolderPersonDto,
} from '../dto/data-source-holders.dto';
import { DataSourceChangeAction } from '../enum/data-source-config.enum';
import { ChangedPerson, DataSourceChange } from '../schema/data-source-change.schema';
import { DataSourceConfig, DataSourceConfigDocument } from '../schema/data-source-config.schema';

/** Who made a change, as the change log keeps it. */
export type ChangeActor = Pick<IRequestUser, 'userId' | 'fullName' | 'username' | 'singleKnownRole'>;

/** The name the change log shows for an actor: the full name, or the username. */
export const actorName = (actor: ChangeActor | undefined): string | undefined =>
  actor?.fullName?.trim() || actor?.username;

/** A change log entry for the given actor, at the given time. */
export const changeBy = (
  actor: ChangeActor | undefined,
  at: Date,
  entry: Omit<DataSourceChange, 'at' | 'byUserId' | 'byName' | 'byRole'>,
): DataSourceChange => ({
  at,
  byUserId: actor?.userId,
  byName: actorName(actor),
  byRole: actor?.singleKnownRole,
  ...entry,
});

/** The people of every data holder, whether the record came from `lean()` (an object) or a document (a Map). */
export const holderPeopleOf = (record: Pick<DataSourceConfig, 'holderPeople'>): Record<string, string[]> => {
  const people = record.holderPeople as unknown;
  if (people instanceof Map) {
    return Object.fromEntries(people.entries());
  }
  return (people as Record<string, string[]>) ?? {};
};

/**
 * The data holders of one data source and the people of each (FDPG-57; TMF rows E-4 and P). Admin set the first data
 * holder when creating the data source; it cannot be removed. The DataSourceAdmin of the data source, and Admin for
 * every data source, add further data holders from Admin's shared list, remove them, and map people to each. The
 * people are the accounts with role DataSourceMember and the key in `assignedDataSources`, read from Keycloak; FDPG
 * keeps the mapping and changes nothing in Keycloak. Every change goes into the record's change log.
 */
@Injectable()
export class DataSourceHoldersService {
  private readonly logger = new Logger(DataSourceHoldersService.name);

  constructor(
    @InjectModel(DataSourceConfig.name) private readonly configModel: Model<DataSourceConfigDocument>,
    private readonly dataHolderService: DataHolderService,
    private readonly keycloakService: KeycloakService,
  ) {}

  /** The page "Data holders": the data holders with their people, and the changes, newest first. */
  async get(rawKey: string): Promise<DataSourceHoldersDto> {
    const record = await this.loadRecord(rawKey);
    const ids = this.holderIdsOf(record);
    const [holders, people] = await Promise.all([
      this.dataHolderService.findByIds(ids),
      this.findPeopleSafely(record.key),
    ]);
    const byId = new Map(holders.map((holder) => [String(holder._id), holder]));
    const mapping = holderPeopleOf(record);
    const changes = record.changes ?? [];

    return {
      key: record.key,
      shortName: record.shortName,
      peopleUnavailable: people === undefined,
      holders: ids
        .filter((id) => byId.has(id))
        .map((id) => this.toHolderDto(byId.get(id), record, mapping[id] ?? [], people, changes)),
      changes: changes
        .slice()
        .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
        .map((change) => this.toChangeDto(change)),
    };
  }

  /** The data holders of the shared list that the data source does not have yet ("Add data holder"). */
  async findCandidates(rawKey: string): Promise<HolderCandidateDto[]> {
    const record = await this.loadRecord(rawKey);
    const present = new Set(this.holderIdsOf(record));
    const all = await this.dataHolderService.findAllNames();
    return all.filter((holder) => !present.has(holder._id));
  }

  /** The accounts "Assign people" offers: role DataSourceMember and the key in `assignedDataSources`. */
  async findPeople(rawKey: string): Promise<HolderPersonDto[]> {
    const record = await this.loadRecord(rawKey);
    return [...(await this.findPeopleOfKey(record.key)).values()].sort((a, b) =>
      this.personName(a).localeCompare(this.personName(b)),
    );
  }

  /** Adds data holders from the shared list. One the data source already has is left as it is. */
  async add(rawKey: string, dataHolderIds: string[], actor: ChangeActor): Promise<DataSourceHoldersDto> {
    const record = await this.loadRecord(rawKey);
    const present = new Set(this.holderIdsOf(record));
    const wanted = [...new Set(dataHolderIds.map((id) => String(id).trim()))].filter((id) => !present.has(id));
    if (!wanted.length) {
      return this.get(record.key);
    }

    const holders = await this.dataHolderService.findByIds(wanted);
    const found = new Set(holders.map((holder) => String(holder._id)));
    const unknown = wanted.filter((id) => !found.has(id));
    if (unknown.length) {
      throw new BadRequestException(`These data holders are not in the shared list: ${unknown.join(', ')}`);
    }

    const at = new Date();
    const changes = holders.map((holder) =>
      changeBy(actor, at, {
        action: DataSourceChangeAction.Added,
        dataHolderId: String(holder._id),
        dataHolderName: holder.name,
      }),
    );
    // $addToSet keeps a data holder added at the same moment by someone else from appearing twice; the log entry of
    // the second call is kept, since that person did add it.
    await this.configModel.updateOne(
      { key: record.key },
      { $addToSet: { dataHolderIds: { $each: wanted } }, $push: { changes: { $each: changes } } },
    );
    return this.get(record.key);
  }

  /**
   * Removes a further data holder from the data source, with its people mapping. The first data holder answers 409.
   * The people keep their access: it follows `assignedDataSources` in Keycloak.
   */
  async remove(rawKey: string, holderId: string, actor: ChangeActor): Promise<DataSourceHoldersDto> {
    const record = await this.loadRecord(rawKey);
    this.checkHolderId(holderId);
    if (record.firstDataHolderId === holderId) {
      throw new ConflictException('The first data holder cannot be removed');
    }
    if (!this.holderIdsOf(record).includes(holderId)) {
      throw new NotFoundException('The data holder is not a data holder of this data source');
    }

    const mapped = holderPeopleOf(record)[holderId] ?? [];
    const [names, people] = await Promise.all([
      this.dataHolderService.findNames([holderId]),
      mapped.length ? this.findPeopleSafely(record.key) : Promise.resolve(new Map<string, HolderPersonDto>()),
    ]);
    const change = changeBy(actor, new Date(), {
      action: DataSourceChangeAction.Removed,
      dataHolderId: holderId,
      dataHolderName: names.get(holderId),
      peopleRemoved: mapped.length ? this.changedPeople(mapped, people) : undefined,
    });

    const result = await this.configModel.updateOne(
      { key: record.key, dataHolderIds: holderId, firstDataHolderId: { $ne: holderId } },
      {
        $pull: { dataHolderIds: holderId },
        $unset: { [`holderPeople.${holderId}`]: 1 },
        $push: { changes: change },
      },
    );
    if (!result.modifiedCount) {
      throw new ConflictException('The data holders of this data source changed meanwhile; nothing was removed');
    }
    return this.get(record.key);
  }

  /**
   * Sets the people of one data holder. Every account must have the role DataSourceMember and the key in
   * `assignedDataSources` now; an account mapped earlier that lost it may stay, so a save does not fail on someone
   * else's change in Keycloak.
   */
  async setPeople(
    rawKey: string,
    holderId: string,
    accountIds: string[],
    actor: ChangeActor,
  ): Promise<DataSourceHoldersDto> {
    const record = await this.loadRecord(rawKey);
    this.checkHolderId(holderId);
    if (!this.holderIdsOf(record).includes(holderId)) {
      throw new NotFoundException('The data holder is not a data holder of this data source');
    }

    const before = holderPeopleOf(record)[holderId] ?? [];
    const wanted = [...new Set(accountIds.map((id) => String(id).trim()).filter(Boolean))];
    const added = wanted.filter((id) => !before.includes(id));
    const removed = before.filter((id) => !wanted.includes(id));
    if (!added.length && !removed.length) {
      return this.get(record.key);
    }

    const people = await this.findPeopleOfKey(record.key);
    const refused = added.filter((id) => !people.has(id));
    if (refused.length) {
      throw new BadRequestException(
        `Only accounts with the role DataSourceMember and ${record.key} in assignedDataSources can be mapped: ${refused.join(', ')}`,
      );
    }

    const names = await this.dataHolderService.findNames([holderId]);
    const change = changeBy(actor, new Date(), {
      action: DataSourceChangeAction.People,
      dataHolderId: holderId,
      dataHolderName: names.get(holderId),
      peopleAdded: added.length ? this.changedPeople(added, people) : undefined,
      peopleRemoved: removed.length ? this.changedPeople(removed, people) : undefined,
    });

    const result = await this.configModel.updateOne(
      { key: record.key, dataHolderIds: holderId },
      { $set: { [`holderPeople.${holderId}`]: wanted }, $push: { changes: change } },
    );
    if (!result.modifiedCount) {
      throw new ConflictException('The data holder was removed meanwhile; nothing was saved');
    }
    return this.get(record.key);
  }

  /** The first data holder first, then the others in the order they were added. */
  private holderIdsOf(record: Pick<DataSourceConfig, 'firstDataHolderId' | 'dataHolderIds'>): string[] {
    return [...new Set([record.firstDataHolderId, ...(record.dataHolderIds ?? [])].filter(Boolean))];
  }

  /** Data-holder ids are used as field names of the people mapping, so only object ids get through. */
  private checkHolderId(holderId: string): void {
    if (!isValidObjectId(holderId) || !/^[a-f0-9]{24}$/i.test(holderId)) {
      throw new NotFoundException('The data holder is not a data holder of this data source');
    }
  }

  private async loadRecord(rawKey: string): Promise<DataSourceConfig> {
    const key = normalizeDataSourceKey(rawKey);
    const record = await this.configModel.findOne({ key }).lean();
    if (!record) {
      throw new NotFoundException(`No configured data source with the key ${key}`);
    }
    return record;
  }

  /**
   * The DataSourceMember accounts that hold the key, by Keycloak id. The same lookup as the warning before a key
   * change (`DataSourceConfigService.findAccountsWithKey`), for one role.
   */
  private async findPeopleOfKey(key: string): Promise<Map<string, HolderPersonDto>> {
    const users: IGetKeycloakUser[] = await this.keycloakService.getUsersByRole(Role.DataSourceMember);
    const people = new Map<string, HolderPersonDto>();
    for (const user of users ?? []) {
      if (user?.id && parseAssignedDataSources(user.attributes?.assignedDataSources).includes(key)) {
        people.set(user.id, {
          id: user.id,
          username: user.username,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          hasAccess: true,
        });
      }
    }
    return people;
  }

  /** As `findPeopleOfKey`, but `undefined` when Keycloak cannot be read, so the page still shows the data holders. */
  private async findPeopleSafely(key: string): Promise<Map<string, HolderPersonDto> | undefined> {
    try {
      return await this.findPeopleOfKey(key);
    } catch (error) {
      this.logger.warn(`Keycloak could not be read for the people of ${key}: ${(error as Error)?.message}`);
      return undefined;
    }
  }

  private personName(person: Pick<HolderPersonDto, 'firstName' | 'lastName' | 'username'>): string {
    return [person.firstName, person.lastName].filter(Boolean).join(' ') || person.username || '';
  }

  private changedPeople(ids: string[], people: Map<string, HolderPersonDto> | undefined): ChangedPerson[] {
    return ids.map((id) => {
      const person = people?.get(id);
      return { id, name: person ? this.personName(person) : undefined };
    });
  }

  private toHolderDto(
    holder: DataHolder,
    record: DataSourceConfig,
    mapped: string[],
    people: Map<string, HolderPersonDto> | undefined,
    changes: DataSourceChange[],
  ): DataSourceHolderDto {
    const id = String(holder._id);
    const added = changes
      .filter(
        (change) =>
          change.dataHolderId === id &&
          (change.action === DataSourceChangeAction.Added || change.action === DataSourceChangeAction.First),
      )
      .pop();
    return {
      _id: id,
      name: holder.name,
      source: holder.source,
      hubExternalIdentifier: holder.hubExternalIdentifier,
      importFileName: holder.importFileName,
      first: id === record.firstDataHolderId,
      addedAt: added?.at,
      addedByName: added?.byName,
      people: mapped.map(
        (accountId) =>
          people?.get(accountId) ?? { id: accountId, username: accountId, hasAccess: people === undefined },
      ),
    };
  }

  private toChangeDto(change: DataSourceChange): DataSourceChangeDto {
    return {
      at: change.at,
      action: change.action,
      byName: change.byName,
      byRole: change.byRole,
      dataHolderId: change.dataHolderId,
      dataHolderName: change.dataHolderName,
      peopleAdded: change.peopleAdded,
      peopleRemoved: change.peopleRemoved,
    };
  }
}
