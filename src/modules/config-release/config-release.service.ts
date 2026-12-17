import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, isValidObjectId, Model, mongo } from 'mongoose';
import { ConfigTemplateService } from 'src/modules/config-template/service/config-template.service';
import { WaveFile, WaveFileDocument } from 'src/modules/data-dictionary/schema/wave-file.schema';
import { EDITABLE_FORM_STATES } from 'src/modules/form-definition/enum/form-definition.enum';
import { FormVersionService } from 'src/modules/form-definition/form-version.service';
import { normalizeDataSourceKey, RESERVED_DATA_SOURCE_KEYS } from 'src/shared/constants/data-source-key.constants';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import {
  ConfigReleaseDetailDto,
  ConfigReleaseGetDto,
  ConfigReleaseQueryDto,
  ConfigReleaseWaveFileDto,
} from './dto/config-release.dto';
import { ConfigReleaseKind, ConfigReleaseStatus } from './enum/config-release.enum';
import { ConfigRelease, ConfigReleaseDocument } from './schema/config-release.schema';

/** What another module gives when it asks for a release. The status, the dates and the decision are this module's. */
export interface ConfigReleaseCreateInput {
  dataSourceKey: string;
  kind: ConfigReleaseKind;
  /** The form-definition document, the template version or the wave file. */
  targetId: string;
  /** Wave files only. */
  wave?: string;
  changeNote?: LocalizedTextDto;
  requestedBy: string;
  /** The requester's name as the account gives it, so the queue need not show a user id (S11). */
  requestedByName?: string;
}

/** What the database refuses a second time, said in the words of each kind. */
const ALREADY_PENDING: Record<ConfigReleaseKind, string> = {
  [ConfigReleaseKind.FormVersion]: 'A form version of this data source is already waiting for release',
  [ConfigReleaseKind.Template]: 'A template of this data source is already waiting for release',
  [ConfigReleaseKind.WaveFile]: 'A file of this wave is already waiting for release',
};

/**
 * Release requests of form versions, templates and wave files, and Admin's decision on them
 * (minimal release. Admin releases, not the FDPG office.
 *
 * The kinds differ only in what a release does to the target. A wave file and a template keep no status of
 * their own: for them the request is the whole record of the release.
 */
@Injectable()
export class ConfigReleaseService {
  private readonly logger = new Logger(ConfigReleaseService.name);

  constructor(
    @InjectModel(ConfigRelease.name) private readonly releaseModel: Model<ConfigReleaseDocument>,
    @InjectModel(WaveFile.name) private readonly waveFileModel: Model<WaveFileDocument>,
    @Inject(forwardRef(() => FormVersionService)) private readonly formVersionService: FormVersionService,
    @Inject(forwardRef(() => ConfigTemplateService)) private readonly configTemplateService: ConfigTemplateService,
  ) {}

  /**
   * The one create call. No other module writes the model, so every kind gets the same defaults.
   *
   * A request that the index refuses may be an orphan no decision can ever succeed on; it is dropped and the
   * insert is tried once more. A second refusal is the real answer, so this never loops.
   */
  async create(input: ConfigReleaseCreateInput): Promise<ConfigRelease> {
    const key = normalizeDataSourceKey(input.dataSourceKey);
    this.assertConfigurable(key);
    try {
      return await this.insert(key, input);
    } catch (error) {
      if (!this.isAlreadyPending(error)) {
        throw error;
      }
    }
    if (!(await this.dropOrphanedPending(key, input.kind))) {
      throw new ConflictException(ALREADY_PENDING[input.kind]);
    }
    try {
      return await this.insert(key, input);
    } catch (error) {
      if (this.isAlreadyPending(error)) {
        throw new ConflictException(ALREADY_PENDING[input.kind]);
      }
      throw error;
    }
  }

  /** Removes a request whose target could not be brought into step with it. */
  async deleteById(id: string): Promise<void> {
    await this.releaseModel.deleteOne({ _id: id });
  }

  /** Oldest first, as Admin's "Releases" lists them. A DataSourceAdmin sees its own data sources only. */
  async findAll(query: ConfigReleaseQueryDto = {}, user?: IRequestUser): Promise<ConfigReleaseGetDto[]> {
    const filter: FilterQuery<ConfigRelease> = {};
    if (query.status) {
      filter.status = query.status;
    }
    if (query.source) {
      const key = normalizeDataSourceKey(query.source);
      this.assertConfigurable(key);
      this.assertOwnKey(key, user);
      filter.dataSourceKey = key;
    } else if (user && !this.isAdmin(user)) {
      const own = this.ownKeys(user);
      if (own.length === 0) {
        return [];
      }
      filter.dataSourceKey = { $in: own };
    }
    const requests = await this.releaseModel.find(filter).sort({ requestedAt: 1 }).lean();
    return this.withTargets(requests);
  }

  async findById(id: string, user?: IRequestUser): Promise<ConfigReleaseDetailDto> {
    const request = await this.load(id);
    this.assertConfigurable(request.dataSourceKey);
    this.assertOwnKey(request.dataSourceKey, user);

    const [enriched] = await this.withTargets([request]);
    const detail: ConfigReleaseDetailDto = enriched;
    if (request.kind === ConfigReleaseKind.FormVersion) {
      detail.formVersion = await this.formVersionService.findTarget(request);
    } else if (request.kind === ConfigReleaseKind.WaveFile) {
      detail.waveFile = await this.findWaveFileTarget(request);
    } else if (request.kind === ConfigReleaseKind.Template) {
      detail.template = await this.configTemplateService.findTarget(request);
    }
    return detail;
  }

  /**
   * Admin's "Release". The request is claimed first, so a second decision on the same request is refused
   * rather than carried out twice; if the target cannot follow, the claim is given back.
   */
  async release(id: string, user: IRequestUser): Promise<ConfigReleaseDetailDto> {
    const request = await this.loadPending(id);
    await this.assertTargetReleasable(request);

    const claimed = await this.claim(id, ConfigReleaseStatus.Released, user);
    let releasedVersion: number | undefined;
    // The claim goes back only when the target did not change. Only `applyRelease` changes it, so only it
    // may be compensated; anything after it runs on a target that is already live.
    try {
      releasedVersion = await this.applyRelease(claimed, user);
    } catch (error) {
      throw await this.withdrawOrGiveClaimBack(claimed, error);
    }
    if (releasedVersion !== undefined) {
      await this.storeReleasedVersion(id, releasedVersion);
    }
    return this.findById(id, user);
  }

  /** Admin's "Send back". The reason is required and reaches the DataSourceAdmin with the request. */
  async sendBack(id: string, rawReason: string, user: IRequestUser): Promise<ConfigReleaseDetailDto> {
    const reason = (rawReason ?? '').trim();
    if (!reason) {
      throw new BadRequestException('A send-back needs a reason');
    }
    const request = await this.loadPending(id);
    const sentBackVersion = await this.nextVersionOf(request);

    const claimed = await this.claim(id, ConfigReleaseStatus.SentBack, user, reason, sentBackVersion);
    try {
      if (claimed.kind === ConfigReleaseKind.FormVersion) {
        await this.formVersionService.sendBack(claimed);
      }
    } catch (error) {
      throw await this.withdrawOrGiveClaimBack(claimed, error);
    }
    return this.findById(id, user);
  }

  /**
   * The number a release would give the target now: a form version or a template gets the next number of its
   * data source; a wave file brings its own version. Only one request per data source and kind waits at a time,
   * so the number cannot change while the request waits.
   */
  private async nextVersionOf(request: ConfigRelease): Promise<number | undefined> {
    switch (request.kind) {
      case ConfigReleaseKind.FormVersion:
        return (await this.formVersionService.findNextVersions([request.dataSourceKey])).get(request.dataSourceKey);
      case ConfigReleaseKind.Template:
        return (await this.configTemplateService.findNextVersions([request.dataSourceKey])).get(request.dataSourceKey);
      case ConfigReleaseKind.WaveFile:
        return undefined;
    }
  }

  /** The number a release gives the target, or nothing where the target brings its own version. */
  private async applyRelease(request: ConfigRelease, user: IRequestUser): Promise<number | undefined> {
    switch (request.kind) {
      case ConfigReleaseKind.FormVersion:
        return this.formVersionService.release(request, user);
      case ConfigReleaseKind.Template:
        return this.configTemplateService.release(request);
      case ConfigReleaseKind.WaveFile:
        // A wave file keeps the version its package names; the release only records the decision.
        return undefined;
    }
  }

  /**
   * Records the number the release gave. The target is live by now, so a failure here is bookkeeping lost,
   * never a reason to undo the release: it is logged and the release stands.
   */
  private async storeReleasedVersion(id: string, releasedVersion: number): Promise<void> {
    try {
      await this.releaseModel.updateOne({ _id: id }, { $set: { releasedVersion } });
    } catch (error) {
      this.logger.error(
        `Release request ${id} was released as version ${releasedVersion}, but the number could not be stored`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  /** Refuses a target that cannot go live: a failed check, or a target that is no longer there. */
  private async assertTargetReleasable(request: ConfigRelease): Promise<void> {
    if (request.kind === ConfigReleaseKind.Template) {
      if (!(await this.configTemplateService.findTarget(request))) {
        throw new ConflictException('The template of this request no longer exists');
      }
      return;
    }
    if (request.kind !== ConfigReleaseKind.WaveFile) {
      return;
    }
    const file = await this.findWaveFile(request.targetId);
    if (!file) {
      throw new ConflictException('The file of this request no longer exists');
    }
    if (!file.readable || (file.summary?.errorCount ?? 0) > 0) {
      throw new ConflictException('Blocked: the check found an error. Send the request back instead.');
    }
  }

  /** Takes the request out of PENDING in one step, so two Admins cannot decide the same request. */
  private async claim(
    id: string,
    status: ConfigReleaseStatus,
    user: IRequestUser,
    sendBackReason?: string,
    sentBackVersion?: number,
  ): Promise<ConfigRelease> {
    const claimed = await this.releaseModel
      .findOneAndUpdate(
        { _id: id, status: ConfigReleaseStatus.Pending },
        {
          $set: {
            status,
            decidedBy: user.userId,
            decidedByName: user.fullName || undefined,
            decidedAt: new Date(),
            sendBackReason,
            sentBackVersion,
          },
        },
        { new: true, lean: true },
      )
      .exec();
    if (!claimed) {
      throw new ConflictException('This request has already been decided');
    }
    return claimed;
  }

  private async insert(key: string, input: ConfigReleaseCreateInput): Promise<ConfigRelease> {
    const created = await this.releaseModel.create({
      dataSourceKey: key,
      kind: input.kind,
      targetId: input.targetId,
      wave: input.wave,
      status: ConfigReleaseStatus.Pending,
      changeNote: {
        de: input.changeNote?.de?.trim() || undefined,
        en: input.changeNote?.en?.trim() || undefined,
      },
      requestedBy: input.requestedBy,
      requestedByName: input.requestedByName?.trim() || undefined,
      requestedAt: new Date(),
    });
    return created.toObject();
  }

  /** The partial unique index on `{dataSourceKey, kind, wave}` refusing a second pending request. */
  private isAlreadyPending(error: unknown): boolean {
    return error instanceof mongo.MongoServerError && error.code === 11000;
  }

  /** Removes the pending request that stands in the way, if it is an orphan. Says whether it did. */
  private async dropOrphanedPending(key: string, kind: ConfigReleaseKind): Promise<boolean> {
    if (kind === ConfigReleaseKind.WaveFile) {
      return false;
    }
    const blocking = await this.releaseModel
      .findOne({ dataSourceKey: key, kind, status: ConfigReleaseStatus.Pending })
      .lean();
    if (!blocking || !(await this.isOrphaned(blocking))) {
      return false;
    }
    await this.deleteById(String(blocking._id));
    return true;
  }

  /**
   * The target of a claimed request could not follow. An orphan is withdrawn, because no decision can ever
   * succeed on it; anything else goes back to PENDING so the decision can be taken again.
   */
  private async withdrawOrGiveClaimBack(request: ConfigRelease, error: unknown): Promise<never> {
    if (await this.isOrphaned(request)) {
      await this.deleteById(String(request._id));
      throw new ConflictException('This request was withdrawn: its draft was never handed over or no longer exists');
    }
    await this.giveClaimBack(String(request._id));
    throw error;
  }

  /**
   * A request no decision can ever succeed on, in either of its two shapes. One is a request left behind by a
   * release request that was torn in two: there is no transaction on a single MongoDB node, so a process that
   * stops between writing the request and moving the form document leaves a request whose draft is still
   * editable. The other is a request whose form document is gone, which nothing can move to RELEASED or
   * SENT_BACK. Both block the data source from asking again, so both are withdrawn where they are met.
   *
   * A template reaches only the second shape: its file is deleted with the template, so a request whose
   * template is gone can never be decided either. A wave file keeps no status of its own and is protected
   * from deletion while its request waits, so its request is the whole record of the release.
   *
   * This is asked only of a request that is pending or was just claimed out of PENDING. A decided request is
   * never tested and never deleted, however missing its target is: it is the record of what was decided, and
   * the list and the review show it as replaced.
   */
  private async isOrphaned(request: ConfigRelease): Promise<boolean> {
    if (request.kind === ConfigReleaseKind.Template) {
      return (await this.configTemplateService.findTarget(request)) === undefined;
    }
    if (request.kind !== ConfigReleaseKind.FormVersion) {
      return false;
    }
    const target = await this.formVersionService.findTarget(request);
    return target === undefined || EDITABLE_FORM_STATES.includes(target.state);
  }

  private async giveClaimBack(id: string): Promise<void> {
    await this.releaseModel.updateOne(
      { _id: id },
      {
        $set: { status: ConfigReleaseStatus.Pending },
        $unset: { decidedBy: 1, decidedByName: 1, decidedAt: 1, sendBackReason: 1, sentBackVersion: 1 },
      },
    );
  }

  private async load(id: string): Promise<ConfigRelease> {
    const request = isValidObjectId(id) ? await this.releaseModel.findById(id).lean() : null;
    if (!request) {
      throw new NotFoundException(`No release request ${id}`);
    }
    return request;
  }

  private async loadPending(id: string): Promise<ConfigRelease> {
    const request = await this.load(id);
    this.assertConfigurable(request.dataSourceKey);
    if (request.status !== ConfigReleaseStatus.Pending) {
      throw new ConflictException('This request has already been decided');
    }
    return request;
  }

  /**
   * The parts of the target each row of Admin's list shows: the number a release would give, the wave file's
   * own version and name, and whether the target is blocked or gone.
   */
  private async withTargets(requests: ConfigRelease[]): Promise<ConfigReleaseGetDto[]> {
    const rows = requests.map((request) => this.toDto(request));
    const pending = rows.filter((row) => row.status === ConfigReleaseStatus.Pending);
    const formRows = rows.filter((row) => row.kind === ConfigReleaseKind.FormVersion);

    const nextFormVersions = await this.formVersionService.findNextVersions(
      pending.filter((row) => row.kind === ConfigReleaseKind.FormVersion).map((row) => row.dataSourceKey),
    );
    const formTargets = await this.formVersionService.findExistingTargets(formRows.map((row) => row.targetId));
    const waveFiles = await this.findWaveFiles(
      rows.filter((row) => row.kind === ConfigReleaseKind.WaveFile).map((row) => row.targetId),
    );
    const templateRows = rows.filter((row) => row.kind === ConfigReleaseKind.Template);
    const nextTemplateVersions = await this.configTemplateService.findNextVersions(
      templateRows.filter((row) => row.status === ConfigReleaseStatus.Pending).map((row) => row.dataSourceKey),
    );
    const templates = await this.configTemplateService.findByIds(templateRows.map((row) => row.targetId));

    for (const row of rows) {
      if (row.kind === ConfigReleaseKind.FormVersion) {
        if (row.status === ConfigReleaseStatus.Pending) {
          row.nextVersion = nextFormVersions.get(row.dataSourceKey);
        }
        if (!formTargets.has(row.targetId)) {
          row.targetMissing = true;
        }
        continue;
      }
      if (row.kind === ConfigReleaseKind.Template) {
        if (row.status === ConfigReleaseStatus.Pending) {
          row.nextVersion = nextTemplateVersions.get(row.dataSourceKey);
        }
        const template = templates.get(row.targetId);
        if (!template) {
          row.targetMissing = true;
          continue;
        }
        row.targetVersion = template.version === undefined ? undefined : String(template.version);
        row.targetName = template.fileName;
        continue;
      }
      if (row.kind !== ConfigReleaseKind.WaveFile) {
        continue;
      }
      const file = waveFiles.get(row.targetId);
      if (!file) {
        row.targetMissing = true;
        continue;
      }
      row.targetVersion = file.version;
      row.targetName = file.fileName;
      row.targetVariables = file.summary?.variables;
      if (!file.readable || (file.summary?.errorCount ?? 0) > 0) {
        row.blocked = true;
      }
    }
    return rows;
  }

  private async findWaveFileTarget(request: ConfigRelease): Promise<ConfigReleaseWaveFileDto | undefined> {
    const file = await this.findWaveFile(request.targetId);
    if (!file) {
      return undefined;
    }
    return {
      _id: String(file._id),
      readable: file.readable,
      wave: file.wave ?? null,
      version: file.version,
      packageTitle: file.packageTitle,
      summary: {
        variables: file.summary.variables,
        level1: file.summary.level1,
        level2: file.summary.level2,
        questionnaires: file.summary.questionnaires ?? [],
        errors: file.summary.errorCount,
        warnings: file.summary.warningCount,
      },
      fileName: file.fileName,
      fileSize: file.fileSize,
      uploadedAt: file.uploadedAt,
      problems: (file.problems ?? []).map(({ level, code, path, variable, params }) => ({
        level,
        code,
        path,
        variable,
        params,
      })),
      changes: file.changes
        ? {
            againstFileId: file.changes.againstFileId,
            againstVersion: file.changes.againstVersion,
            added: file.changes.added ?? [],
            removed: file.changes.removed ?? [],
            changed: file.changes.changed ?? [],
          }
        : undefined,
    };
  }

  private async findWaveFile(targetId: string): Promise<WaveFile | null> {
    return (await this.findWaveFiles([targetId])).get(targetId) ?? null;
  }

  /** The variables are left out: one RKI file holds 576 of them and the review never shows them. */
  private async findWaveFiles(targetIds: string[]): Promise<Map<string, WaveFile>> {
    const ids = [...new Set(targetIds)].filter((id) => isValidObjectId(id));
    if (ids.length === 0) {
      return new Map();
    }
    const files = await this.waveFileModel.find({ _id: { $in: ids } }, { variables: 0 }).lean();
    return new Map(files.map((file) => [String(file._id), file]));
  }

  private isAdmin(user: IRequestUser): boolean {
    return user.singleKnownRole === Role.Admin;
  }

  private ownKeys(user: IRequestUser): string[] {
    return (user.dataSourceKeys ?? []).filter((key) => !RESERVED_DATA_SOURCE_KEYS.includes(key));
  }

  /** MII is built into FDPG and is never configured here. */
  private assertConfigurable(key: string): void {
    if (RESERVED_DATA_SOURCE_KEYS.includes(key)) {
      throw new ForbiddenException(`${key} is built into FDPG and is not configured here`);
    }
  }

  private assertOwnKey(key: string, user?: IRequestUser): void {
    if (!user || this.isAdmin(user)) {
      return;
    }
    if (!this.ownKeys(user).includes(key)) {
      throw new ForbiddenException(`Data source ${key} is not assigned to this account`);
    }
  }

  private toDto(request: ConfigRelease): ConfigReleaseGetDto {
    return {
      _id: String(request._id),
      dataSourceKey: request.dataSourceKey,
      kind: request.kind,
      targetId: request.targetId,
      wave: request.wave,
      status: request.status,
      changeNote: request.changeNote,
      requestedBy: request.requestedBy,
      requestedByName: request.requestedByName,
      requestedAt: request.requestedAt,
      decidedBy: request.decidedBy,
      decidedByName: request.decidedByName,
      decidedAt: request.decidedAt,
      sendBackReason: request.sendBackReason,
      releasedVersion: request.releasedVersion,
      sentBackVersion: request.sentBackVersion,
    };
  }
}
