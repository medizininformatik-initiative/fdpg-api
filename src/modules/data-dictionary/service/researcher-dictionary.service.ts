import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { ConfigReleaseKind } from 'src/modules/config-release/enum/config-release.enum';
import { ConfigRelease, ConfigReleaseDocument } from 'src/modules/config-release/schema/config-release.schema';
import { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { WaveSelection } from 'src/modules/proposal/schema/sub-schema/wave-selection.schema';
import { normalizeDataSourceKey, RESERVED_DATA_SOURCE_KEYS } from 'src/shared/constants/data-source-key.constants';
import {
  ResearcherDictionaryDto,
  ResearcherVariableDto,
  ResearcherWaveFileDetailDto,
  ResearcherWaveFileDto,
} from '../dto/researcher-dictionary.dto';
import { WaveFileStatus, WaveSelectionErrorCode } from '../enum/data-dictionary.enum';
import { DictionaryVariable, WaveFile, WaveFileDocument } from '../schema/wave-file.schema';
import { WaveFileWithStatus, withWaveFileStatus } from '../util/wave-file-status.util';

/** What the list needs of a file: everything but the variables, the report and the extra properties. */
const LIST_PROJECTION = { variables: 0, problems: 0, extra: 0, changes: 0 };

/** Files researchers may read: the current release of a wave, and older releases that applications keep. */
const RELEASED_STATUSES = [WaveFileStatus.Released, WaveFileStatus.Retired];

/** One selection as the application sends it; the server sets `wave` and `version`. */
export type WaveSelectionInput = Pick<WaveSelection, 'fileId' | 'variables'> & Partial<WaveSelection>;

const sameWave = (a: string | null | undefined, b: string | null | undefined) => (a ?? null) === (b ?? null);

/**
 * The researchers' side of a Method B data dictionary (FDPG-32): the released wave files and their variables for
 * page 3, and the server's check of the variables an application chose. Every Method B data source works the same
 * way (FDPG-31); nothing here knows a particular data source.
 */
@Injectable()
export class ResearcherDictionaryService {
  constructor(
    @InjectModel(WaveFile.name) private readonly waveFileModel: Model<WaveFileDocument>,
    @InjectModel(ConfigRelease.name) private readonly configReleaseModel: Model<ConfigReleaseDocument>,
    private readonly dataSourceConfigService: DataSourceConfigService,
  ) {}

  /** The current release of each wave, newest wave first, with the data source's questionnaire rule. */
  async findDictionary(rawKey: string): Promise<ResearcherDictionaryDto> {
    const { key, questionnaireAnsweredByAll } = await this.loadForResearchers(rawKey);
    const files = await this.findReleased(key);
    return {
      key,
      questionnaireAnsweredByAll,
      waves: files
        .filter((file) => file.status === WaveFileStatus.Released)
        .sort((a, b) => (b.wave ?? '').localeCompare(a.wave ?? '', undefined, { numeric: true }))
        .map((file) => this.toFileDto(file)),
    };
  }

  /**
   * One released wave file with its variables. A retired file is found too: an application keeps the file version it
   * started with (FDPG-32), so the review still shows its texts.
   */
  async findFile(rawKey: string, fileId: string): Promise<ResearcherWaveFileDetailDto> {
    const { key } = await this.loadForResearchers(rawKey);
    const file = isValidObjectId(fileId) ? (await this.findReleased(key)).find((f) => String(f._id) === fileId) : null;
    if (!file) {
      throw new NotFoundException(`No released wave file ${fileId} for ${key}`);
    }
    const stored = await this.waveFileModel.findById(file._id, { variables: 1 }).lean();
    return { ...this.toFileDto(file), variables: (stored?.variables ?? []).map((v) => this.toVariableDto(v)) };
  }

  /**
   * Checks the variables an application chose from the data source's dictionary and returns them as they are stored
   * (FDPG-32). Each selection names a released wave file of the data source; a file is accepted only while it is the
   * current release of its wave, unless the application already holds it (an application keeps its file version).
   * One selection per wave; names are trimmed, repeats dropped, and every name must be in the file. At a hand-in the
   * application needs at least one wave, and every chosen wave at least one variable.
   * @param key the configured data source's key, normalised
   * @param selections what the application sends
   * @param stored what the application held before this change; empty for a new application or a new data source
   * @param handIn whether this change hands the application in
   * @returns the selections to store, or `undefined` when there are none
   */
  async checkSelections(
    key: string,
    selections: WaveSelectionInput[] | undefined,
    stored: WaveSelection[] | undefined,
    handIn: boolean,
  ): Promise<WaveSelection[] | undefined> {
    const chosen = selections ?? [];
    if (!chosen.length && !handIn) {
      return undefined;
    }
    const record = await this.dataSourceConfigService.findByKey(key);
    if (record?.variableMethod !== VariableMethod.B) {
      if (chosen.length) {
        throw new BadRequestException({
          code: WaveSelectionErrorCode.NotMethodB,
          message: `${key} does not use a data dictionary (Method B), so no variables can be chosen from one`,
        });
      }
      return undefined;
    }

    const files = chosen.length ? await this.findReleased(key) : [];
    const storedIds = new Set((stored ?? []).map((selection) => selection.fileId));
    const result: WaveSelection[] = [];
    for (const selection of chosen) {
      const file = files.find((candidate) => String(candidate._id) === selection.fileId);
      if (!file || (file.status !== WaveFileStatus.Released && !storedIds.has(String(file._id)))) {
        throw new BadRequestException({
          code: WaveSelectionErrorCode.FileNotReleased,
          message: `${selection.fileId} is not a released wave file of ${key}. Reload the page to see the current release.`,
          fileId: selection.fileId,
        });
      }
      if (result.some((other) => sameWave(other.wave, file.wave))) {
        throw new BadRequestException({
          code: WaveSelectionErrorCode.WaveChosenTwice,
          message: `Wave ${file.wave ?? '(none)'} is chosen twice`,
          wave: file.wave,
        });
      }
      const names = [...new Set((selection.variables ?? []).map((name) => name.trim()).filter(Boolean))];
      const known = new Set(await this.loadVariableNames(file._id));
      const unknown = names.filter((name) => !known.has(name));
      if (unknown.length) {
        throw new BadRequestException({
          code: WaveSelectionErrorCode.UnknownVariables,
          message: `${file.wave ? `Wave ${file.wave}, version` : 'Version'} ${file.version} does not hold: ${unknown.join(', ')}`,
          wave: file.wave,
          version: file.version,
          unknown,
        });
      }
      result.push({ fileId: String(file._id), wave: file.wave ?? null, version: file.version, variables: names });
    }

    if (handIn && (!result.length || result.some((selection) => !selection.variables.length))) {
      throw new BadRequestException({
        code: WaveSelectionErrorCode.NoVariableChosen,
        message: 'Choose at least one variable of each chosen wave on page 3 before handing in the application',
      });
    }
    return result.length ? result : undefined;
  }

  /** A configured Method B data source researchers can see: 403 for MII, 404 if not offered, 409 for another method. */
  private async loadForResearchers(rawKey: string): Promise<{ key: string; questionnaireAnsweredByAll?: string }> {
    const key = normalizeDataSourceKey(rawKey);
    if (RESERVED_DATA_SOURCE_KEYS.includes(key)) {
      throw new ForbiddenException(`${key} is built into FDPG and has no data dictionary`);
    }
    // Active or paused, with something released: the data sources whose applications researchers can open.
    const offered = await this.dataSourceConfigService.findForResearchers(key);
    if (offered.variableMethod !== VariableMethod.B) {
      throw new ConflictException(`${key} does not use a data dictionary (Method B)`);
    }
    const record = await this.dataSourceConfigService.findByKey(key);
    return { key, questionnaireAnsweredByAll: record?.questionnaireAnsweredByAll };
  }

  /** The data source's released and retired files, without variables. */
  private async findReleased(key: string): Promise<WaveFileWithStatus[]> {
    const [files, requests] = await Promise.all([
      this.waveFileModel.find({ dataSourceKey: key, readable: true }, LIST_PROJECTION).lean(),
      this.configReleaseModel.find({ dataSourceKey: key, kind: ConfigReleaseKind.WaveFile }).lean(),
    ]);
    return withWaveFileStatus(files, requests).filter((file) => RELEASED_STATUSES.includes(file.status));
  }

  private async loadVariableNames(fileId: unknown): Promise<string[]> {
    const stored = await this.waveFileModel.findById(fileId, { 'variables.name': 1 }).lean();
    return (stored?.variables ?? []).map((variable) => variable.name);
  }

  private toFileDto(file: WaveFileWithStatus): ResearcherWaveFileDto {
    return {
      _id: String(file._id),
      wave: file.wave ?? null,
      version: file.version,
      packageTitle: file.packageTitle,
      packageDescription: file.packageDescription,
      status: file.status as WaveFileStatus.Released | WaveFileStatus.Retired,
      variableCount: file.summary?.variables ?? 0,
      questionnaires: file.summary?.questionnaires ?? [],
    };
  }

  private toVariableDto(variable: DictionaryVariable): ResearcherVariableDto {
    return {
      name: variable.name,
      text: variable.text,
      description: variable.title && variable.description !== variable.text ? variable.description : undefined,
      type: variable.type,
      categories: variable.categories,
      categoriesOrdered: variable.categoriesOrdered,
      minimum: variable.minimum,
      maximum: variable.maximum,
      missingValues: variable.missingValues,
      level1: variable.level1,
      level2: variable.level2,
      instrument: variable.instrument,
      questionnaires: variable.questionnaires,
    };
  }
}
