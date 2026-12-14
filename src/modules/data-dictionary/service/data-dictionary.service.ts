import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, mongo } from 'mongoose';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { ConfigReleaseKind, ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { ConfigRelease, ConfigReleaseDocument } from 'src/modules/config-release/schema/config-release.schema';
import { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { normalizeDataSourceKey } from 'src/shared/constants/data-source-key.constants';
import { hasLocalizedText, LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { CheckableFile, checkUpload } from 'src/shared/utils/check-upload.util';
import { WaveFileGetDto, WaveFileReleaseRequestDto, WaveFileReportDto } from '../dto/wave-file.dto';
import { ProblemCode, ProblemLevel, WaveFileStatus } from '../enum/data-dictionary.enum';
import { parseWavePackage, ParsedWavePackage } from '../import/data-package.parser';
import { assertJsonTextFile } from '../import/json-text.check';
import {
  DictionaryVariable,
  WaveFile,
  WaveFileChanges,
  WaveFileDocument,
  WaveFileProblem,
  WaveFileSummary,
} from '../schema/wave-file.schema';

/** A file with the status read from its release requests. */
type FileWithStatus = WaveFile & { status: WaveFileStatus; releaseRequest?: ConfigRelease };

/** Statuses a DataSourceAdmin can still change: replace, discard, request release. */
const OPEN_STATUSES = [WaveFileStatus.Draft, WaveFileStatus.SentBack];

/** The list leaves the variables out: the RKI Panel's 2024 file has 576. */
const WITHOUT_VARIABLES = { variables: 0 };

/** Names the wave file in the upload log. Its content is stored in the database, never as an object. */
const WAVE_FILE_OBJECT_NAME = 'data-source-configs/wave-file';

/** The same JSON for the same content, whatever the order of the keys. */
const stableJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
};

const sameWave = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === (b ?? null);

/**
 * Method B wave files (F3, FDPG-30): upload with the check report, storage in the internal model, "Discard" and
 * "Request release". The release itself is the minimal release's (`config-release`, Dimitris): a file counts as
 * released once its request in `config-releases` has the status `RELEASED`, and a later release of the same wave
 * retires it.
 */
@Injectable()
export class DataDictionaryService {
  private readonly logger = new Logger(DataDictionaryService.name);

  constructor(
    @InjectModel(WaveFile.name) private readonly waveFileModel: Model<WaveFileDocument>,
    @InjectModel(ConfigRelease.name) private readonly configReleaseModel: Model<ConfigReleaseDocument>,
    private readonly dataSourceConfigService: DataSourceConfigService,
    private readonly antivirusService: AntivirusService,
  ) {}

  /** Every file of the data source, newest wave first, then newest upload first. */
  async findAll(rawKey: string): Promise<WaveFileGetDto[]> {
    const key = await this.loadMethodBKey(rawKey);
    const files = await this.findWithStatus(key);
    return files
      .sort(
        (a, b) =>
          (b.wave ?? '').localeCompare(a.wave ?? '', undefined, { numeric: true }) ||
          new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime(),
      )
      .map((file) => this.toDto(file));
  }

  /** One file with its report. The id of another data source's file gives 404. */
  async findOne(rawKey: string, id: string): Promise<WaveFileReportDto> {
    const key = await this.loadMethodBKey(rawKey);
    return this.toReport(await this.loadWithStatus(key, id));
  }

  /**
   * Checks and stores an uploaded wave file. Every problem goes into the report; a file with an error is kept so the
   * DataSourceAdmin can read it. A readable file replaces the unreleased file of the same wave. While a file of that
   * wave waits for release, the upload is refused and nothing is stored.
   */
  async upload(
    rawKey: string,
    file: CheckableFile | undefined,
    user: Pick<IRequestUser, 'userId'>,
  ): Promise<WaveFileReportDto> {
    const key = await this.loadMethodBKey(rawKey);
    if (!file?.buffer) {
      throw new BadRequestException('No file uploaded');
    }

    // The file is parsed into the database rather than stored as an object, so the upload policy
    // has to be applied here: nothing on the storage path ever sees it.
    await checkUpload(this.logger, file, ConfigUpload.DataDictionaryWaveFile, WAVE_FILE_OBJECT_NAME);
    assertJsonTextFile(file.originalname, file.buffer);

    // Scanned before anything is read out of the file. The purpose decides what an outage does,
    // and this one is a new upload path, so the upload is refused rather than kept unscanned.
    await this.antivirusService.assertFileIsAcceptable(file, {
      context: WAVE_FILE_OBJECT_NAME,
      purpose: ConfigUpload.DataDictionaryWaveFile,
    });

    const parsed = parseWavePackage(file.buffer);
    const others = await this.findWithStatus(key);
    const replaced = parsed.readable
      ? others.filter((other) => this.isOpenFileOfWave(other, parsed.wave))
      : ([] as FileWithStatus[]);

    if (
      parsed.readable &&
      others.some(
        (other) => other.readable && sameWave(other.wave, parsed.wave) && other.status === WaveFileStatus.Pending,
      )
    ) {
      throw new ConflictException(
        'A file of this wave is waiting for release. Upload a new file once Admin has released it or sent it back.',
      );
    }

    const problems = parsed.readable
      ? [...this.checkAgainstOtherFiles(parsed, others, replaced), ...parsed.problems]
      : parsed.problems;
    const released = parsed.readable ? this.currentReleased(others, parsed.wave) : undefined;

    const created = await this.waveFileModel.create({
      dataSourceKey: key,
      readable: parsed.readable,
      wave: parsed.wave,
      version: parsed.version,
      packageName: parsed.packageName,
      packageTitle: parsed.packageTitle,
      packageDescription: parsed.packageDescription,
      variables: parsed.variables,
      extra: parsed.extra,
      problems: this.sortProblems(problems),
      summary: this.summarise(parsed.variables, problems),
      changes: released ? await this.compareWith(parsed.variables, released) : undefined,
      fileName: file.originalname,
      fileSize: file.size ?? file.buffer.length,
      uploadedBy: user.userId,
      uploadedAt: new Date(),
    });

    await this.deleteIfStillOpen(key, replaced);
    return this.toReport({ ...created.toObject(), status: WaveFileStatus.Draft });
  }

  /** "Discard": removes a file that was never requested for release, or was sent back. */
  async discard(rawKey: string, id: string): Promise<void> {
    const key = await this.loadMethodBKey(rawKey);
    const file = await this.loadWithStatus(key, id);
    if (!OPEN_STATUSES.includes(file.status)) {
      throw new ConflictException(`A file that is ${file.status} cannot be discarded`);
    }
    await this.waveFileModel.deleteOne({ _id: file._id, dataSourceKey: key });
  }

  /**
   * "Request release" with a change note: a `WAVE_FILE` request in `config-releases` (minimal release). Refused for a
   * file whose check found an error ("Blocked: check failed"), for a file that is not open, and while another file
   * of the same wave waits.
   */
  async requestRelease(
    rawKey: string,
    id: string,
    changeNote: LocalizedTextDto,
    user: Pick<IRequestUser, 'userId'>,
  ): Promise<WaveFileReportDto> {
    const key = await this.loadMethodBKey(rawKey);
    if (!hasLocalizedText(changeNote)) {
      throw new BadRequestException('A release request needs a change note in German or English');
    }
    const others = await this.findWithStatus(key);
    const file = others.find((other) => String(other._id) === id);
    if (!file) {
      throw new NotFoundException(`No wave file ${id} for ${key}`);
    }
    if (!OPEN_STATUSES.includes(file.status)) {
      throw new ConflictException(`A file that is ${file.status} cannot be requested for release`);
    }
    // The other files may have changed since the upload: check the wave id and the version again.
    const recheck = file.readable
      ? this.checkAgainstOtherFiles(
          file,
          others.filter((other) => other !== file),
          [],
        )
      : [];
    if (!file.readable || file.summary.errorCount > 0 || recheck.length > 0) {
      throw new ConflictException('Blocked: the check found an error. Correct the file and upload it again.');
    }

    const released = this.currentReleased(others, file.wave);
    const changes = released ? await this.compareWith(await this.loadVariables(file), released) : undefined;

    let request: ConfigRelease;
    try {
      request = (
        await this.configReleaseModel.create({
          dataSourceKey: key,
          kind: ConfigReleaseKind.WaveFile,
          targetId: String(file._id),
          wave: file.wave ?? undefined,
          status: ConfigReleaseStatus.Pending,
          changeNote: { de: changeNote.de?.trim() || undefined, en: changeNote.en?.trim() || undefined },
          requestedBy: user.userId,
          requestedAt: new Date(),
        })
      ).toObject();
    } catch (error) {
      if (error instanceof mongo.MongoServerError && error.code === 11000) {
        throw new ConflictException('A file of this wave is already waiting for release');
      }
      throw error;
    }

    // A replacement upload may have removed the file in the meantime (no transaction on a single MongoDB node).
    const updated = await this.waveFileModel.findOneAndUpdate(
      { _id: file._id, dataSourceKey: key },
      changes ? { $set: { changes } } : { $unset: { changes: 1 } },
      { new: true, projection: WITHOUT_VARIABLES },
    );
    if (!updated) {
      await this.configReleaseModel.deleteOne({ _id: request._id });
      throw new ConflictException('The file was replaced in the meantime');
    }
    return this.toReport({ ...updated.toObject(), status: WaveFileStatus.Pending, releaseRequest: request });
  }

  /** The wave id and version checks, which need the data source's other files. */
  private checkAgainstOtherFiles(
    file: Pick<ParsedWavePackage, 'wave' | 'version'>,
    others: FileWithStatus[],
    replaced: FileWithStatus[],
  ): WaveFileProblem[] {
    const problems: WaveFileProblem[] = [];
    // A file counts for the wave rule when it is released, waiting, or an open draft without an error.
    const standing = others.filter(
      (other) =>
        other.readable &&
        !replaced.includes(other) &&
        other.status !== WaveFileStatus.Retired &&
        (!OPEN_STATUSES.includes(other.status) || other.summary.errorCount === 0),
    );
    const fileHasWave = file.wave !== null;
    const mismatch = standing.find((other) => (other.wave !== null) !== fileHasWave);
    if (mismatch) {
      problems.push({
        level: ProblemLevel.Error,
        code: ProblemCode.WaveIdMismatch,
        path: 'metadata_fdpg.wave',
        params: { fileHasWave, wave: file.wave, otherFile: mismatch.fileName, otherWave: mismatch.wave },
      });
    }
    const released = others.find(
      (other) =>
        other.readable &&
        sameWave(other.wave, file.wave) &&
        other.version === file.version &&
        [WaveFileStatus.Released, WaveFileStatus.Retired].includes(other.status),
    );
    if (file.version && released) {
      problems.push({
        level: ProblemLevel.Error,
        code: ProblemCode.VersionAlreadyReleased,
        path: 'version',
        params: { version: file.version, wave: file.wave },
      });
    }
    return problems;
  }

  /** The changes against the released file of the same wave, by variable name. */
  private async compareWith(variables: DictionaryVariable[], released: FileWithStatus): Promise<WaveFileChanges> {
    const before = new Map((await this.loadVariables(released)).map((variable) => [variable.name, variable]));
    const names = new Set(variables.map((variable) => variable.name));
    return {
      againstFileId: String(released._id),
      againstVersion: released.version,
      added: variables.filter((variable) => !before.has(variable.name)).map((variable) => variable.name),
      removed: [...before.keys()].filter((name) => !names.has(name)),
      changed: variables
        .filter(
          (variable) => before.has(variable.name) && stableJson(before.get(variable.name)) !== stableJson(variable),
        )
        .map((variable) => variable.name),
    };
  }

  private async loadVariables(file: Pick<WaveFile, '_id'>): Promise<DictionaryVariable[]> {
    const stored = await this.waveFileModel.findById(file._id, { variables: 1 }).lean();
    return stored?.variables ?? [];
  }

  /**
   * Deletes the replaced files, but only those still open: a file whose release was requested in the meantime stays.
   * A file is deleted only while its `updatedAt` is the one read before the upload. "Request release" changes it
   * after creating the request, so a request created during the upload either keeps its file or is taken back.
   */
  private async deleteIfStillOpen(key: string, replaced: FileWithStatus[]): Promise<void> {
    if (!replaced.length) {
      return;
    }
    const ids = replaced.map((file) => String(file._id));
    const requested = await this.configReleaseModel
      .find(
        {
          dataSourceKey: key,
          kind: ConfigReleaseKind.WaveFile,
          targetId: { $in: ids },
          status: { $in: [ConfigReleaseStatus.Pending, ConfigReleaseStatus.Released] },
        },
        { targetId: 1 },
      )
      .lean();
    const keep = new Set(requested.map((request) => request.targetId));
    const remove = replaced.filter((file) => !keep.has(String(file._id)));
    if (remove.length) {
      await this.waveFileModel.deleteMany({
        dataSourceKey: key,
        $or: remove.map((file) => ({ _id: file._id, updatedAt: file.updatedAt })),
      });
    }
  }

  private isOpenFileOfWave(file: FileWithStatus, wave: string | null): boolean {
    return file.readable && sameWave(file.wave, wave) && OPEN_STATUSES.includes(file.status);
  }

  private currentReleased(files: FileWithStatus[], wave: string | null): FileWithStatus | undefined {
    return files.find((file) => file.readable && sameWave(file.wave, wave) && file.status === WaveFileStatus.Released);
  }

  /** The files of a data source, without variables, with the status their release requests give them. */
  private async findWithStatus(key: string): Promise<FileWithStatus[]> {
    const [files, requests] = await Promise.all([
      this.waveFileModel.find({ dataSourceKey: key }, WITHOUT_VARIABLES).lean(),
      this.configReleaseModel.find({ dataSourceKey: key, kind: ConfigReleaseKind.WaveFile }).lean(),
    ]);
    return this.withStatus(files, requests);
  }

  private async loadWithStatus(key: string, id: string): Promise<FileWithStatus> {
    if (!isValidObjectId(id)) {
      throw new NotFoundException(`No wave file ${id} for ${key}`);
    }
    const file = (await this.findWithStatus(key)).find((candidate) => String(candidate._id) === id);
    if (!file) {
      throw new NotFoundException(`No wave file ${id} for ${key}`);
    }
    return file;
  }

  /**
   * The status of each file from its release requests: released if a request was released (retired once a later
   * release of the same wave exists), pending while one waits, sent back if the latest was sent back, else a draft.
   */
  private withStatus(files: WaveFile[], requests: ConfigRelease[]): FileWithStatus[] {
    const byTarget = new Map<string, ConfigRelease[]>();
    for (const request of requests) {
      byTarget.set(request.targetId, [...(byTarget.get(request.targetId) ?? []), request]);
    }
    const releasedAt = (request: ConfigRelease) => new Date(request.decidedAt ?? request.requestedAt).getTime();
    const latestRelease = new Map<string | null, { fileId: string; at: number }>();
    for (const file of files) {
      const release = (byTarget.get(String(file._id)) ?? []).find(
        (request) => request.status === ConfigReleaseStatus.Released,
      );
      if (!release) {
        continue;
      }
      const current = latestRelease.get(file.wave ?? null);
      if (!current || releasedAt(release) > current.at) {
        latestRelease.set(file.wave ?? null, { fileId: String(file._id), at: releasedAt(release) });
      }
    }

    return files.map((file) => {
      const own = (byTarget.get(String(file._id)) ?? []).sort(
        (a, b) => new Date(a.requestedAt).getTime() - new Date(b.requestedAt).getTime(),
      );
      const latest = own[own.length - 1];
      let status: WaveFileStatus;
      if (own.some((request) => request.status === ConfigReleaseStatus.Released)) {
        status =
          latestRelease.get(file.wave ?? null)?.fileId === String(file._id)
            ? WaveFileStatus.Released
            : WaveFileStatus.Retired;
      } else if (own.some((request) => request.status === ConfigReleaseStatus.Pending)) {
        status = WaveFileStatus.Pending;
      } else if (latest?.status === ConfigReleaseStatus.SentBack) {
        status = WaveFileStatus.SentBack;
      } else {
        status = WaveFileStatus.Draft;
      }
      return { ...file, status, releaseRequest: latest };
    });
  }

  /** The key of a Method B data source; 404 without a record, 409 for another method. */
  private async loadMethodBKey(rawKey: string): Promise<string> {
    const key = normalizeDataSourceKey(rawKey);
    const record = await this.dataSourceConfigService.findByKey(key);
    if (!record) {
      throw new NotFoundException(`No configured data source with the key ${key}`);
    }
    if (record.variableMethod !== VariableMethod.B) {
      throw new ConflictException(`${key} does not use a data dictionary (Method B)`);
    }
    return key;
  }

  /** Errors first, then warnings; within each, in file order. */
  private sortProblems(problems: WaveFileProblem[]): WaveFileProblem[] {
    return [
      ...problems.filter((problem) => problem.level === ProblemLevel.Error),
      ...problems.filter((problem) => problem.level === ProblemLevel.Warning),
    ];
  }

  private summarise(variables: DictionaryVariable[], problems: WaveFileProblem[]): WaveFileSummary {
    const errorCount = problems.filter((problem) => problem.level === ProblemLevel.Error).length;
    return {
      variables: variables.length,
      level1: new Set(variables.map((variable) => variable.level1).filter(Boolean)).size,
      level2: new Set(
        variables.filter((variable) => variable.level2).map((variable) => `${variable.level1}\u0000${variable.level2}`),
      ).size,
      questionnaires: [...new Set(variables.map((variable) => variable.questionnaire).filter(Boolean))].sort(),
      errorCount,
      warningCount: problems.length - errorCount,
    };
  }

  private toRequestDto(request?: ConfigRelease): WaveFileReleaseRequestDto | undefined {
    return request
      ? {
          _id: String(request._id),
          status: request.status,
          changeNote: request.changeNote,
          requestedAt: request.requestedAt,
          decidedAt: request.decidedAt,
          sendBackReason: request.sendBackReason,
        }
      : undefined;
  }

  private toDto(file: FileWithStatus): WaveFileGetDto {
    return {
      _id: String(file._id),
      dataSourceKey: file.dataSourceKey,
      readable: file.readable,
      wave: file.wave ?? null,
      version: file.version,
      packageName: file.packageName,
      packageTitle: file.packageTitle,
      status: file.status,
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
      releaseRequest: this.toRequestDto(file.releaseRequest),
    };
  }

  private toReport(file: FileWithStatus): WaveFileReportDto {
    return {
      ...this.toDto(file),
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
}
