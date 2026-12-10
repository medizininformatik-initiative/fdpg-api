import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, mongo } from 'mongoose';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { ConfigRelease, ConfigReleaseDocument } from 'src/modules/config-release/schema/config-release.schema';
import { DataHolderService } from 'src/modules/data-holder/data-holder.service';
import { DataSourceStatus } from 'src/modules/data-source/enum/data-source-status.enum';
import { DataSourceService } from 'src/modules/data-source/service/data-source.service';
import { FormDefinition, FormDefinitionDocument } from 'src/modules/form-definition/schema/form-definition.schema';
import { KeycloakService } from 'src/modules/user/keycloak.service';
import {
  BUILT_IN_HUB_RECORDS,
  DATA_SOURCE_KEY_REGEX,
  normalizeDataSourceKey,
  parseAssignedDataSources,
  RESERVED_DATA_SOURCE_KEYS,
} from 'src/shared/constants/data-source-key.constants';
import { hasLocalizedText, LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { Role } from 'src/shared/enums/role.enum';
import {
  DataSourceConfigCreateDto,
  DataSourceConfigGetDto,
  DataSourceConfigUpdateDto,
  DataSourceKeyAccountDto,
} from '../dto/data-source-config.dto';
import { DataSourceConfigStatus } from '../enum/data-source-config.enum';
import { DataSourceConfig, DataSourceConfigDocument } from '../schema/data-source-config.schema';

/** A collection that stores a data source's key in its field `dataSourceKey`. */
type KeyHolderModel = Model<{ dataSourceKey: string }>;

/** Roles whose accounts carry data-source keys in `assignedDataSources`. */
const ROLES_WITH_DATA_SOURCE_KEYS: Role[] = [Role.DataSourceAdmin, Role.DataSourceMember];

/** The records of configured data sources (F1). */
@Injectable()
export class DataSourceConfigService {
  /**
   * Every collection that stores the key in `dataSourceKey`, so a key change rewrites them (F1). A new collection
   * that stores the key is added here; `data-source-config.service.spec.ts` fails while one is missing.
   */
  private readonly keyHolders: { collection: string; model: KeyHolderModel }[];

  constructor(
    @InjectModel(DataSourceConfig.name) private readonly configModel: Model<DataSourceConfigDocument>,
    @InjectModel(FormDefinition.name) formDefinitionModel: Model<FormDefinitionDocument>,
    @InjectModel(ConfigRelease.name) configReleaseModel: Model<ConfigReleaseDocument>,
    private readonly dataHolderService: DataHolderService,
    private readonly dataSourceService: DataSourceService,
    private readonly keycloakService: KeycloakService,
  ) {
    this.keyHolders = [
      { collection: 'form-definitions', model: formDefinitionModel as unknown as KeyHolderModel },
      { collection: 'config-releases', model: configReleaseModel as unknown as KeyHolderModel },
    ];
  }

  /** The collections a key change rewrites, by name. */
  get keyHolderCollections(): string[] {
    return this.keyHolders.map((holder) => holder.collection);
  }

  /** Admin's list: every record, with the date its Hub record was withdrawn where it was. */
  async findAll(): Promise<DataSourceConfigGetDto[]> {
    const records = await this.configModel.find().sort({ key: 1 }).lean();
    const withdrawn = await this.dataSourceService.findWithdrawnDates(
      records.map((record) => record.hubExternalIdentifier).filter(Boolean),
    );
    return records.map((record) => this.toDto(record, withdrawn.get(record.hubExternalIdentifier)));
  }

  /** One entry per key; a key without a record gives only `{ key }`. Order of `keys` is kept. */
  async findForKeys(keys: string[]): Promise<DataSourceConfigGetDto[]> {
    const normalized = [...new Set(keys.map(normalizeDataSourceKey).filter(Boolean))];
    const records = await this.configModel.find({ key: { $in: normalized } }).lean();
    const byKey = new Map(records.map((record) => [record.key, record]));
    return normalized.map((key) => (byKey.has(key) ? this.toDto(byKey.get(key)) : { key }));
  }

  async findByKey(rawKey: string): Promise<DataSourceConfigGetDto | null> {
    const record = await this.configModel.findOne({ key: normalizeDataSourceKey(rawKey) }).lean();
    return record ? this.toDto(record) : null;
  }

  /** Admin's view of one record, with the date its Hub record was withdrawn where it was. */
  async getByKey(rawKey: string): Promise<DataSourceConfigGetDto> {
    const record = await this.loadRecord(rawKey);
    const withdrawn = record.hubExternalIdentifier
      ? await this.dataSourceService.findWithdrawnDates([record.hubExternalIdentifier])
      : new Map<string, Date>();
    return this.toDto(record, withdrawn.get(record.hubExternalIdentifier));
  }

  async create(dto: DataSourceConfigCreateDto): Promise<DataSourceConfigGetDto> {
    const key = this.checkKey(dto.key);

    const shortName = dto.shortName?.trim();
    if (!shortName) {
      throw new BadRequestException('A data source needs a short name');
    }
    if (!hasLocalizedText(dto.name)) {
      throw new BadRequestException('A data source needs a name in German or English');
    }

    const hubExternalIdentifier = dto.hubExternalIdentifier?.trim() || undefined;
    if (hubExternalIdentifier) {
      await this.checkHubRecordCanBecomeDataSource(hubExternalIdentifier);
    }

    if (!(await this.dataHolderService.exists(dto.firstDataHolderId))) {
      throw new BadRequestException('The first data holder is not in the list of data holders');
    }

    try {
      const created = await this.configModel.create({
        key,
        shortName,
        name: this.trimText(dto.name),
        description: this.descriptionOrUndefined(dto.description),
        hubExternalIdentifier,
        variableMethod: dto.variableMethod,
        firstDataHolderId: dto.firstDataHolderId,
        dataHolderIds: [dto.firstDataHolderId],
        status: DataSourceConfigStatus.InSetup,
      });
      return this.toDto(created.toObject());
    } catch (error) {
      if (this.isDuplicateKeyError(error)) {
        throw new ConflictException('The key or the Health Study Hub record already has a data source');
      }
      throw error;
    }
  }

  /** Admin edits the short name, the names and the description (F1). A sync never changes them. */
  async update(rawKey: string, dto: DataSourceConfigUpdateDto): Promise<DataSourceConfigGetDto> {
    const record = await this.loadRecord(rawKey);
    const set: Partial<DataSourceConfig> = {};
    const unset: Record<string, 1> = {};

    if (dto.shortName !== undefined) {
      const shortName = dto.shortName.trim();
      if (!shortName) {
        throw new BadRequestException('A data source needs a short name');
      }
      set.shortName = shortName;
    }
    if (dto.name !== undefined) {
      if (!hasLocalizedText(dto.name)) {
        throw new BadRequestException('A data source needs a name in German or English');
      }
      set.name = this.trimText(dto.name);
    }
    if (dto.description !== undefined) {
      const description = this.descriptionOrUndefined(dto.description);
      if (description) {
        set.description = description;
      } else {
        unset.description = 1;
      }
    }

    await this.configModel.updateOne({ key: record.key }, { $set: set, $unset: unset });
    return this.getByKey(record.key);
  }

  /**
   * Changes the key of a data source that was never switched on (F1, team lead 9 December 2026).
   *
   * The collections that store the key are rewritten first and the record last. Local MongoDB has no replica set,
   * so there is no transaction: if the call stops half-way, repeating it finishes the change, because the record
   * still holds the old key and the rewritten collections no longer do. If the record changed in between (switched
   * on, or the new key taken), the collections are set back and the call answers 409.
   */
  async changeKey(rawKey: string, rawNewKey: string): Promise<DataSourceConfigGetDto> {
    const record = await this.loadRecord(rawKey);
    const oldKey = record.key;
    const newKey = this.checkKey(rawNewKey);

    if (newKey === oldKey) {
      return this.getByKey(oldKey);
    }
    if (record.status !== DataSourceConfigStatus.InSetup) {
      throw new ConflictException('The key can change only while the data source is in setup');
    }
    if (await this.configModel.exists({ key: newKey })) {
      throw new ConflictException(`The key ${newKey} already belongs to a data source`);
    }

    await this.rewriteKeyHolders(oldKey, newKey);

    let changed = false;
    try {
      const result = await this.configModel.updateOne(
        { key: oldKey, status: DataSourceConfigStatus.InSetup },
        { $set: { key: newKey } },
      );
      changed = result.modifiedCount > 0;
    } catch (error) {
      if (!this.isDuplicateKeyError(error)) {
        throw error;
      }
    }
    if (!changed) {
      await this.rewriteKeyHolders(newKey, oldKey);
      throw new ConflictException('The data source changed while its key was being changed; nothing was changed');
    }

    return this.getByKey(newKey);
  }

  /**
   * The accounts with role DataSourceAdmin or DataSourceMember whose `assignedDataSources` holds the key. Read
   * fresh from Keycloak. FDPG does not change them (decision 5): before a key change Admin sees who loses access
   * until DevOps gives them the new key.
   */
  async findAccountsWithKey(rawKey: string): Promise<DataSourceKeyAccountDto[]> {
    const { key } = await this.loadRecord(rawKey);
    const byUsername = new Map<string, DataSourceKeyAccountDto>();

    for (const role of ROLES_WITH_DATA_SOURCE_KEYS) {
      const users = await this.keycloakService.getUsersByRole(role);
      for (const user of users) {
        if (!parseAssignedDataSources(user.attributes?.assignedDataSources).includes(key)) {
          continue;
        }
        const account = byUsername.get(user.username) ?? {
          username: user.username,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          roles: [],
        };
        account.roles.push(role);
        byUsername.set(user.username, account);
      }
    }

    return [...byUsername.values()].sort((a, b) => a.username.localeCompare(b.username));
  }

  /**
   * Admin's one "Active" switch (F1). On: `ACTIVE`. Off: `PAUSED`, or `IN_SETUP` for a data source that was never
   * switched on, so its key stays changeable. FDPG-26 adds the "Before researchers see it" checks to switching on.
   */
  async setActive(rawKey: string, active: boolean): Promise<DataSourceConfigGetDto> {
    const record = await this.loadRecord(rawKey);

    let status: DataSourceConfigStatus;
    if (active) {
      status = DataSourceConfigStatus.Active;
    } else if (record.status === DataSourceConfigStatus.InSetup) {
      status = DataSourceConfigStatus.InSetup;
    } else {
      status = DataSourceConfigStatus.Paused;
    }

    if (status !== record.status) {
      await this.configModel.updateOne({ key: record.key }, { $set: { status } });
    }
    return this.getByKey(record.key);
  }

  private async loadRecord(rawKey: string): Promise<DataSourceConfig> {
    const key = normalizeDataSourceKey(rawKey);
    const record = await this.configModel.findOne({ key }).lean();
    if (!record) {
      throw new NotFoundException(`No configured data source with the key ${key}`);
    }
    return record;
  }

  /** The key, normalised and checked: its format, and not a key built into FDPG. */
  private checkKey(rawKey: string): string {
    const key = normalizeDataSourceKey(rawKey);
    if (!DATA_SOURCE_KEY_REGEX.test(key)) {
      throw new BadRequestException(
        'The key needs 2 to 12 capital letters, digits or "_" and must start with a letter',
      );
    }
    if (RESERVED_DATA_SOURCE_KEYS.includes(key)) {
      throw new BadRequestException(`The key ${key} belongs to a data source built into FDPG`);
    }
    return key;
  }

  /**
   * A Hub record becomes a data source only when Admin approved it and it is still in the Hub. The MII record
   * never does. A second data source from the same record is refused by the unique index (409).
   */
  private async checkHubRecordCanBecomeDataSource(hubExternalIdentifier: string): Promise<void> {
    if (BUILT_IN_HUB_RECORDS[hubExternalIdentifier] === PlatformIdentifier.Mii) {
      throw new BadRequestException('The Health Study Hub record of MII cannot become a configured data source');
    }
    const record = await this.dataSourceService.getByExternalIdentifier(hubExternalIdentifier);
    if (!record) {
      throw new BadRequestException(`The Health Study Hub record ${hubExternalIdentifier} does not exist`);
    }
    if (record.status !== DataSourceStatus.APPROVED) {
      throw new BadRequestException('Approve the Health Study Hub record before creating its data source');
    }
    if (record.withdrawnAt) {
      throw new BadRequestException('The Health Study Hub record was withdrawn from the Hub');
    }
  }

  private async rewriteKeyHolders(fromKey: string, toKey: string): Promise<void> {
    for (const { model } of this.keyHolders) {
      await model.updateMany({ dataSourceKey: fromKey }, { $set: { dataSourceKey: toKey } });
    }
  }

  private trimText(text: LocalizedTextDto): LocalizedTextDto {
    return { de: text.de?.trim() || undefined, en: text.en?.trim() || undefined };
  }

  private descriptionOrUndefined(text: LocalizedTextDto | undefined): LocalizedTextDto | undefined {
    if (!text) {
      return undefined;
    }
    const trimmed = this.trimText(text);
    return trimmed.de || trimmed.en ? trimmed : undefined;
  }

  private isDuplicateKeyError(error: unknown): boolean {
    return error instanceof mongo.MongoServerError && error.code === 11000;
  }

  private toDto(record: DataSourceConfig, hubWithdrawnAt?: Date): DataSourceConfigGetDto {
    return {
      key: record.key,
      shortName: record.shortName,
      name: record.name,
      description: record.description,
      hubExternalIdentifier: record.hubExternalIdentifier,
      variableMethod: record.variableMethod,
      firstDataHolderId: record.firstDataHolderId,
      dataHolderIds: record.dataHolderIds,
      status: record.status,
      createdAt: record.createdAt,
      hubWithdrawnAt,
    };
  }
}
