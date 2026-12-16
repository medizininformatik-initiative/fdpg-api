import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, mongo } from 'mongoose';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { ConfigReleaseKind, ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { ConfigRelease, ConfigReleaseDocument } from 'src/modules/config-release/schema/config-release.schema';
import { ConfigTemplate, ConfigTemplateDocument } from 'src/modules/config-template/schema/config-template.schema';
import {
  VariableGuidance,
  VariableGuidanceDocument,
} from 'src/modules/config-template/schema/variable-guidance.schema';
import { DataHolderService } from 'src/modules/data-holder/data-holder.service';
import { WaveFile, WaveFileDocument } from 'src/modules/data-dictionary/schema/wave-file.schema';
import { TextImage, TextImageDocument } from 'src/modules/guide/images/text-image.schema';
import { DataSourceStatus } from 'src/modules/data-source/enum/data-source-status.enum';
import { DataSourceService } from 'src/modules/data-source/service/data-source.service';
import { FormDefinitionState } from 'src/modules/form-definition/enum/form-definition.enum';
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
  OfferedDataSourceDto,
} from '../dto/data-source-config.dto';
import { DataSourceReadinessDto, ReadinessStepDto } from '../dto/data-source-holders.dto';
import {
  DataSourceChangeAction,
  DataSourceConfigStatus,
  ReadinessItem,
  ReadinessState,
  VariableMethod,
  WithdrawnChoice,
} from '../enum/data-source-config.enum';
import { DataSourceChange } from '../schema/data-source-change.schema';
import { DataSourceConfig, DataSourceConfigDocument } from '../schema/data-source-config.schema';
import { actorName, ChangeActor, changeBy } from './data-source-holders.service';
import { filterOfferedDataSources, OfferedDataSourceSearch } from '../utils/offered-data-source-search.util';

/** A collection that stores a data source's key in one of its fields. */
type KeyHolderModel = Model<Record<string, unknown>>;

/** The fields that hold a data source's key. */
type KeyHolderField = 'dataSourceKey' | 'openDraftOf';

/** The release that page 3 needs, per variable method; Method C needs none (FDPG-26). */
const VARIABLES_RELEASE_KIND: Partial<Record<VariableMethod, ConfigReleaseKind>> = {
  [VariableMethod.A]: ConfigReleaseKind.Template,
  [VariableMethod.B]: ConfigReleaseKind.WaveFile,
};

/** Roles whose accounts carry data-source keys in `assignedDataSources`. */
const ROLES_WITH_DATA_SOURCE_KEYS: Role[] = [Role.DataSourceAdmin, Role.DataSourceMember];

/** The records of configured data sources (F1). */
@Injectable()
export class DataSourceConfigService {
  private readonly logger = new Logger(DataSourceConfigService.name);

  /**
   * Every collection and field that stores the key, so a key change rewrites them (F1). A new collection that
   * stores the key in `dataSourceKey` is added here; `data-source-config.service.spec.ts` fails while one is
   * missing.
   */
  private readonly keyHolders: { collection: string; field: KeyHolderField; model: KeyHolderModel }[];

  constructor(
    @InjectModel(DataSourceConfig.name) private readonly configModel: Model<DataSourceConfigDocument>,
    @InjectModel(FormDefinition.name) private readonly formDefinitionModel: Model<FormDefinitionDocument>,
    @InjectModel(ConfigRelease.name) private readonly configReleaseModel: Model<ConfigReleaseDocument>,
    @InjectModel(WaveFile.name) private readonly waveFileModel: Model<WaveFileDocument>,
    @InjectModel(ConfigTemplate.name) private readonly configTemplateModel: Model<ConfigTemplateDocument>,
    @InjectModel(VariableGuidance.name) private readonly variableGuidanceModel: Model<VariableGuidanceDocument>,
    @InjectModel(TextImage.name) private readonly textImageModel: Model<TextImageDocument>,
    private readonly dataHolderService: DataHolderService,
    private readonly dataSourceService: DataSourceService,
    private readonly keycloakService: KeycloakService,
  ) {
    const formDefinitions = this.formDefinitionModel as unknown as KeyHolderModel;
    this.keyHolders = [
      { collection: 'form-definitions', field: 'dataSourceKey', model: formDefinitions },
      // The editor finds the open draft by this field. Left behind, the editor of the new key would start an
      // empty draft, and a later data source with the old key would inherit this one.
      { collection: 'form-definitions', field: 'openDraftOf', model: formDefinitions },
      {
        collection: 'config-releases',
        field: 'dataSourceKey',
        model: this.configReleaseModel as unknown as KeyHolderModel,
      },
      { collection: 'wave-files', field: 'dataSourceKey', model: this.waveFileModel as unknown as KeyHolderModel },
      {
        collection: 'config-templates',
        field: 'dataSourceKey',
        model: this.configTemplateModel as unknown as KeyHolderModel,
      },
      {
        collection: 'variable-guidance',
        field: 'dataSourceKey',
        model: this.variableGuidanceModel as unknown as KeyHolderModel,
      },
      // The pictures of a data source's guidance for researchers (FDPG-28).
      { collection: 'text-images', field: 'dataSourceKey', model: this.textImageModel as unknown as KeyHolderModel },
    ];
  }

  /** The collections a key change rewrites, by name. */
  get keyHolderCollections(): string[] {
    return [...new Set(this.keyHolders.map((holder) => holder.collection))];
  }

  /** The fields a key change rewrites, as `collection.field`. */
  get keyHolderFields(): string[] {
    return this.keyHolders.map((holder) => `${holder.collection}.${holder.field}`);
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

  /**
   * Creates a data source in setup (F1). From an approved Hub record, every data holder Admin chose at approval is
   * kept, the first one first (S1, Jira FDPG-26: "When approving a record, Admin chooses one or more data holders").
   * The change log starts with the first data holder and the others.
   */
  async create(dto: DataSourceConfigCreateDto, actor?: ChangeActor): Promise<DataSourceConfigGetDto> {
    const key = this.checkKey(dto.key);

    const shortName = dto.shortName?.trim();
    if (!shortName) {
      throw new BadRequestException('A data source needs a short name');
    }
    if (!hasLocalizedText(dto.name)) {
      throw new BadRequestException('A data source needs a name in German or English');
    }

    const hubExternalIdentifier = dto.hubExternalIdentifier?.trim() || undefined;
    const approvedHolderIds = hubExternalIdentifier
      ? await this.checkHubRecordCanBecomeDataSource(hubExternalIdentifier)
      : [];

    if (!(await this.dataHolderService.exists(dto.firstDataHolderId))) {
      throw new BadRequestException('The first data holder is not in the list of data holders');
    }

    // A data holder removed from the list since the approval is left out rather than kept as a dangling id.
    const candidateIds = [...new Set([dto.firstDataHolderId, ...approvedHolderIds])];
    const names = await this.dataHolderService.findNames(candidateIds);
    const dataHolderIds = candidateIds.filter((id) => id === dto.firstDataHolderId || names.has(id));
    const at = new Date();
    const changes: DataSourceChange[] = dataHolderIds.map((id) =>
      changeBy(actor, at, {
        action: id === dto.firstDataHolderId ? DataSourceChangeAction.First : DataSourceChangeAction.Added,
        dataHolderId: id,
        dataHolderName: names.get(id),
      }),
    );

    try {
      const created = await this.configModel.create({
        key,
        shortName,
        name: this.trimText(dto.name),
        description: this.descriptionOrUndefined(dto.description),
        hubExternalIdentifier,
        variableMethod: dto.variableMethod,
        firstDataHolderId: dto.firstDataHolderId,
        dataHolderIds,
        changes,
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

    if (dto.shortName != null) {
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
    if (dto.questionnaireAnsweredByAll != null) {
      if (record.variableMethod !== VariableMethod.B) {
        throw new BadRequestException(
          'Only a data source with Method B has a questionnaire every participant answered',
        );
      }
      const questionnaire = dto.questionnaireAnsweredByAll.trim();
      if (questionnaire) {
        set.questionnaireAnsweredByAll = questionnaire;
      } else {
        unset.questionnaireAnsweredByAll = 1;
      }
    }

    await this.configModel.updateOne({ key: record.key }, { $set: set, $unset: unset });
    return this.getByKey(record.key);
  }

  /**
   * Changes the key of a data source that was never switched on (F1, team lead 9 December 2026).
   *
   * The collections that store the key are rewritten first and the record last. Local MongoDB has no replica set,
   * so there is no transaction. If a rewrite fails, or the record changed in between (switched on, or the new key
   * taken), the collections are set back to the old key and the call fails, so it can be repeated. A process that
   * stops half-way cannot set them back: the record keeps the old key, a repeat answers 409 because the new key is
   * held, and the fields of `keyHolders` that hold the new key must be set back to the old one by hand.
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
    // Data left under the new key would be merged with this data source's and moved with it on a rollback.
    if (await this.isKeyHeld(newKey)) {
      throw new ConflictException(`Stored data of an earlier data source still uses the key ${newKey}`);
    }

    try {
      await this.rewriteKeyHolders(oldKey, newKey);
    } catch (error) {
      await this.setKeyHoldersBack(newKey, oldKey);
      throw error;
    }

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
   * Admin's one "Active" switch (F1). On: `ACTIVE`, but only when everything else "Before researchers see it" asks
   * for is there (FDPG-26); otherwise 409 with the missing items. Off: `PAUSED`, or `IN_SETUP` for a data source that
   * was never switched on, so its key stays changeable. Pausing takes the data source off page 1; applications that
   * started with it keep it.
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

    if (active && record.status !== DataSourceConfigStatus.Active) {
      const missing = await this.findMissingBeforeResearchers(record);
      if (missing.length) {
        throw new ConflictException({
          statusCode: 409,
          message: 'The data source cannot be switched on before researchers can use it',
          missing,
        });
      }
    }

    if (status !== record.status) {
      await this.configModel.updateOne({ key: record.key }, { $set: { status } });
    }
    return this.getByKey(record.key);
  }

  /**
   * What "Before researchers see it" still misses, apart from the "Active" switch itself (FDPG-26): a DataSourceAdmin
   * account with the key, the template (Method A) or a wave file of the data dictionary (Method B) released, and the
   * first form version released. The releases are read from `config-releases` and `form-definitions`, which the
   * minimal release writes; the accounts are read from Keycloak, which FDPG does not change (decision 5).
   */
  async findMissingBeforeResearchers(
    record: Pick<DataSourceConfig, 'key' | 'variableMethod'>,
  ): Promise<ReadinessItem[]> {
    const [hasAccount, formVersions, variablesReleased] = await Promise.all([
      this.hasDataSourceAdminAccount(record.key),
      this.findLatestReleasedFormVersions([record.key]),
      this.findKeysWithReleasedVariables([record.key]),
    ]);

    const missing: ReadinessItem[] = [];
    if (!hasAccount) {
      missing.push(ReadinessItem.DataSourceAdminAccount);
    }
    if (!this.variablesReady(record, variablesReleased)) {
      missing.push(ReadinessItem.VariablesReleased);
    }
    if (!formVersions.has(record.key)) {
      missing.push(ReadinessItem.FormVersionReleased);
    }
    return missing;
  }

  /**
   * "Before researchers see it" on the registry page (FDPG-26; TMF row: "a DataSourceAdmin with access, the released
   * template or data dictionary, the first released form version, 'Active'"). The same checks as the "Active" switch.
   * When Keycloak cannot be read, the account step is UNKNOWN rather than failing the page.
   */
  async getReadiness(rawKey: string): Promise<DataSourceReadinessDto> {
    const record = await this.loadRecord(rawKey);
    const [account, formVersions, variablesReleased] = await Promise.all([
      this.hasDataSourceAdminAccount(record.key).then(
        (has) => (has ? ReadinessState.Done : ReadinessState.Missing),
        (error) => {
          this.logger.warn(`Keycloak could not be read for the readiness of ${record.key}: ${error?.message}`);
          return ReadinessState.Unknown;
        },
      ),
      this.findLatestReleasedFormVersions([record.key]),
      this.findKeysWithReleasedVariables([record.key]),
    ]);
    const state = (done: boolean) => (done ? ReadinessState.Done : ReadinessState.Missing);
    const steps: ReadinessStepDto[] = [
      { item: ReadinessItem.DataSourceAdminAccount, state: account },
      { item: ReadinessItem.VariablesReleased, state: state(this.variablesReady(record, variablesReleased)) },
      { item: ReadinessItem.FormVersionReleased, state: state(formVersions.has(record.key)) },
      { item: 'ACTIVE', state: state(record.status === DataSourceConfigStatus.Active) },
    ];
    return { steps, variablesNeeded: !!VARIABLES_RELEASE_KIND[record.variableMethod] };
  }

  /**
   * Admin's choice on a data source whose Hub record left the Health Study Hub (FDPG-26, decision 3). "Keep visible"
   * changes nothing and records that Admin saw it. "Hide" pauses the data source as the "Active" switch does (one
   * never switched on stays in setup). The choice goes into the change log; a later choice replaces the earlier one.
   */
  async decideWithdrawn(rawKey: string, choice: WithdrawnChoice, actor: ChangeActor): Promise<DataSourceConfigGetDto> {
    const record = await this.loadRecord(rawKey);
    const withdrawn = record.hubExternalIdentifier
      ? await this.dataSourceService.findWithdrawnDates([record.hubExternalIdentifier])
      : new Map<string, Date>();
    if (!withdrawn.has(record.hubExternalIdentifier)) {
      throw new ConflictException('The Health Study Hub record of this data source was not withdrawn');
    }

    const at = new Date();
    const set: Partial<DataSourceConfig> = {
      withdrawnDecision: { choice, at, byUserId: actor?.userId, byName: actorName(actor) },
    };
    if (choice === WithdrawnChoice.Hide && record.status === DataSourceConfigStatus.Active) {
      set.status = DataSourceConfigStatus.Paused;
    }
    const change = changeBy(actor, at, {
      action:
        choice === WithdrawnChoice.Hide
          ? DataSourceChangeAction.WithdrawnHide
          : DataSourceChangeAction.WithdrawnKeepVisible,
    });
    await this.configModel.updateOne({ key: record.key }, { $set: set, $push: { changes: change } });
    return this.getByKey(record.key);
  }

  /**
   * Page 1 (FDPG-26): every data source researchers can choose now. "Active" is on and the first form version and,
   * for Method A and B, the template or a wave file are released. The DataSourceAdmin account was checked when Admin
   * switched the data source on; it is not read from Keycloak on every page view.
   *
   * The search of page 1 (FDPG-27) narrows that list in memory, after the checks: the search words never reach a
   * database query, and the search covers exactly the texts researchers see.
   */
  async findOffered(search: OfferedDataSourceSearch = {}): Promise<OfferedDataSourceDto[]> {
    const records = await this.configModel
      .find({ status: DataSourceConfigStatus.Active })
      .sort({ shortName: 1 })
      .lean();
    return filterOfferedDataSources(await this.toOffered(records), search);
  }

  /**
   * One configured data source as researchers see it, also while paused, so an application that started with it
   * still shows its name. A data source in setup, or one with nothing released, is not found.
   */
  async findForResearchers(rawKey: string): Promise<OfferedDataSourceDto> {
    const record = await this.configModel
      .findOne({
        key: normalizeDataSourceKey(rawKey),
        status: { $in: [DataSourceConfigStatus.Active, DataSourceConfigStatus.Paused] },
      })
      .lean();
    const [offered] = record ? await this.toOffered([record]) : [];
    if (!offered) {
      throw new NotFoundException(`No data source with the key ${normalizeDataSourceKey(rawKey)} for researchers`);
    }
    return offered;
  }

  /**
   * The released form version a new application to this data source starts with, or `undefined` while researchers
   * cannot choose the data source (FDPG-26: page 1 and the API offer the same data sources).
   */
  async findOfferedFormVersion(rawKey: string): Promise<number | undefined> {
    const record = await this.configModel
      .findOne({ key: normalizeDataSourceKey(rawKey), status: DataSourceConfigStatus.Active })
      .lean();
    if (!record) {
      return undefined;
    }
    const [offered] = await this.toOffered([record]);
    return offered?.formVersion;
  }

  private async toOffered(records: DataSourceConfig[]): Promise<OfferedDataSourceDto[]> {
    if (!records.length) {
      return [];
    }
    const keys = records.map((record) => record.key);
    const [formVersions, variablesReleased] = await Promise.all([
      this.findLatestReleasedFormVersions(keys),
      this.findKeysWithReleasedVariables(keys),
    ]);
    const ready = records.filter(
      (record) => formVersions.has(record.key) && this.variablesReady(record, variablesReleased),
    );

    const holderIds = ready.flatMap((record) => [record.firstDataHolderId, ...(record.dataHolderIds ?? [])]);
    const [holderNames, hubDetails] = await Promise.all([
      this.dataHolderService.findNames(holderIds),
      this.dataSourceService.findDetailsForResearchers(
        ready.map((record) => record.hubExternalIdentifier).filter(Boolean),
      ),
    ]);

    return ready.map((record) => {
      const hub = record.hubExternalIdentifier ? hubDetails.get(record.hubExternalIdentifier) : undefined;
      const ids = [...new Set([record.firstDataHolderId, ...(record.dataHolderIds ?? [])])];
      return {
        key: record.key,
        shortName: record.shortName,
        name: record.name,
        description: record.description,
        variableMethod: record.variableMethod,
        formVersion: formVersions.get(record.key),
        status: record.status,
        dataHolders: ids.filter((id) => holderNames.has(id)).map((id) => ({ _id: id, name: holderNames.get(id) })),
        hubRecord: hub
          ? {
              externalIdentifier: hub.externalIdentifier,
              titles: (hub.titles ?? []).map(({ language, value }) => ({ language, value })),
              descriptions: (hub.descriptions ?? []).map(({ language, value }) => ({ language, value })),
              keywords: hub.keywords ?? [],
            }
          : undefined,
      };
    });
  }

  /** Method C needs nothing released for page 3; Method A a template, Method B a wave file of the dictionary. */
  private variablesReady(
    record: Pick<DataSourceConfig, 'key' | 'variableMethod'>,
    released: Map<ConfigReleaseKind, Set<string>>,
  ): boolean {
    const kind = VARIABLES_RELEASE_KIND[record.variableMethod];
    return !kind || (released.get(kind)?.has(record.key) ?? false);
  }

  /** The highest released form version per key. */
  private async findLatestReleasedFormVersions(keys: string[]): Promise<Map<string, number>> {
    const rows = await this.formDefinitionModel.aggregate<{ _id: string; version: number }>([
      {
        $match: {
          dataSourceKey: { $in: keys },
          state: FormDefinitionState.Released,
          version: { $type: 'number' },
        },
      },
      { $group: { _id: '$dataSourceKey', version: { $max: '$version' } } },
    ]);
    return new Map(rows.map((row) => [row._id, row.version]));
  }

  /** The keys with a released template and with a released wave file. */
  private async findKeysWithReleasedVariables(keys: string[]): Promise<Map<ConfigReleaseKind, Set<string>>> {
    const releases = await this.configReleaseModel
      .find(
        {
          dataSourceKey: { $in: keys },
          status: ConfigReleaseStatus.Released,
          kind: { $in: Object.values(VARIABLES_RELEASE_KIND) },
        },
        { dataSourceKey: 1, kind: 1 },
      )
      .lean();
    const byKind = new Map<ConfigReleaseKind, Set<string>>();
    for (const release of releases) {
      if (!byKind.has(release.kind)) {
        byKind.set(release.kind, new Set());
      }
      byKind.get(release.kind).add(release.dataSourceKey);
    }
    return byKind;
  }

  private async hasDataSourceAdminAccount(key: string): Promise<boolean> {
    const accounts = await this.keycloakService.getUsersByRole(Role.DataSourceAdmin);
    return accounts.some((account) => parseAssignedDataSources(account.attributes?.assignedDataSources).includes(key));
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
  private async checkHubRecordCanBecomeDataSource(hubExternalIdentifier: string): Promise<string[]> {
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
    return record.dataHolderIds ?? [];
  }

  private async rewriteKeyHolders(fromKey: string, toKey: string): Promise<void> {
    for (const { model, field } of this.keyHolders) {
      await model.updateMany({ [field]: fromKey }, { $set: { [field]: toKey } });
    }
  }

  /**
   * Undoes a failed rewrite. The new key held nothing before (`isKeyHeld`), so everything under it is this data
   * source's. A failure here is logged and the first error is the one the caller gets.
   */
  private async setKeyHoldersBack(newKey: string, oldKey: string): Promise<void> {
    try {
      await this.rewriteKeyHolders(newKey, oldKey);
    } catch (rollbackError) {
      this.logger.error(
        `The key change from ${oldKey} to ${newKey} failed and could not be set back; stored data under ${newKey} must be set back to ${oldKey} by hand`,
        rollbackError instanceof Error ? rollbackError.stack : String(rollbackError),
      );
    }
  }

  private async isKeyHeld(key: string): Promise<boolean> {
    for (const { model, field } of this.keyHolders) {
      if (await model.exists({ [field]: key })) {
        return true;
      }
    }
    return false;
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
      questionnaireAnsweredByAll: record.questionnaireAnsweredByAll,
      status: record.status,
      createdAt: record.createdAt,
      hubWithdrawnAt,
      withdrawnDecision: record.withdrawnDecision
        ? {
            choice: record.withdrawnDecision.choice,
            at: record.withdrawnDecision.at,
            byName: record.withdrawnDecision.byName,
          }
        : undefined,
    };
  }
}
