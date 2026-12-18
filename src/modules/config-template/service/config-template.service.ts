import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, mongo } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { ConfigReleaseService } from 'src/modules/config-release/config-release.service';
import { ConfigReleaseKind, ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { ConfigRelease, ConfigReleaseDocument } from 'src/modules/config-release/schema/config-release.schema';
import { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { cleanFormattedText, cleanPlainText } from 'src/modules/guide/formatted-text/clean-formatted-text';
import { TextImageUploadedDto } from 'src/modules/guide/images/text-image.dto';
import { TextImageKind } from 'src/modules/guide/images/text-image.enum';
import { TextImageFile, TextImageService } from 'src/modules/guide/images/text-image.service';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { StorageService } from 'src/modules/storage/storage.service';
import { normalizeDataSourceKey } from 'src/shared/constants/data-source-key.constants';
import { hasLocalizedText, LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import {
  ConfigTemplateGetDto,
  ConfigTemplateReleaseRequestDto,
  OfferedTemplateDto,
  VariableGuidanceGetDto,
  VariableGuidanceUpdateDto,
} from '../dto/config-template.dto';
import { TemplateStatus } from '../enum/config-template.enum';
import { readTemplateFormat } from '../import/template-format';
import { ConfigTemplate, ConfigTemplateDocument } from '../schema/config-template.schema';
import { VariableGuidance, VariableGuidanceDocument, VariableGuidanceImage } from '../schema/variable-guidance.schema';

/** A template with the status its release requests give it. */
export type TemplateWithStatus = ConfigTemplate & { status: TemplateStatus; releaseRequest?: ConfigRelease };

/** Statuses a DataSourceAdmin can still change: replace, discard, request release. */
const OPEN_STATUSES = [TemplateStatus.Draft, TemplateStatus.SentBack];

/** Where template files live. The path carries the file's own id, never the data source's key. */
const TEMPLATE_BLOB_PREFIX = 'data-source-configs/templates';

/** The file as it is downloaded. */
export interface TemplateDownload {
  buffer: Buffer;
  fileName: string;
  mimetype: SupportedMimetype;
}

/**
 * Template versions of a Method A data source: upload, the guidance for researchers, "Discard" and
 * "Request release", and the file researchers download.
 *
 * The release itself is the minimal release's (`config-release`): a template counts as released once Admin's
 * decision has given it a version, and a later release retires it.
 */
@Injectable()
export class ConfigTemplateService {
  private readonly logger = new Logger(ConfigTemplateService.name);

  constructor(
    @InjectModel(ConfigTemplate.name) private readonly templateModel: Model<ConfigTemplateDocument>,
    @InjectModel(VariableGuidance.name) private readonly guidanceModel: Model<VariableGuidanceDocument>,
    @InjectModel(ConfigRelease.name) private readonly configReleaseModel: Model<ConfigReleaseDocument>,
    private readonly configReleaseService: ConfigReleaseService,
    private readonly dataSourceConfigService: DataSourceConfigService,
    private readonly storageService: StorageService,
    private readonly textImageService: TextImageService,
  ) {}

  /** Every template version of the data source, newest upload first. */
  async findAll(rawKey: string): Promise<ConfigTemplateGetDto[]> {
    const key = await this.loadMethodAKey(rawKey);
    return (await this.findWithStatus(key))
      .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime())
      .map((template) => this.toDto(template));
  }

  /** The guidance page 3 shows above the download. It applies as soon as it is saved; no release. */
  async findGuidance(rawKey: string): Promise<VariableGuidanceGetDto> {
    const key = await this.loadMethodAKey(rawKey);
    return this.toGuidanceDto(await this.guidanceModel.findOne({ dataSourceKey: key }).lean());
  }

  /** Replaces the guidance. Empty text removes it; the text is cleaned before it is stored. */
  async saveGuidance(
    rawKey: string,
    dto: VariableGuidanceUpdateDto,
    user: Pick<IRequestUser, 'userId'>,
  ): Promise<VariableGuidanceGetDto> {
    const key = await this.loadMethodAKey(rawKey);
    const text = {
      de: cleanFormattedText(dto.text?.de),
      en: cleanFormattedText(dto.text?.en),
    };
    const images = await this.cleanGuidanceImages(key, dto.images ?? []);
    // Mongoose drops a field set to `undefined` from an update, so emptied guidance has to be unset explicitly,
    // or the text the data source just cleared would stay on page 3.
    const $set: Partial<VariableGuidance> = { updatedBy: user.userId };
    const $unset: Record<string, 1> = {};
    if (hasLocalizedText(text)) {
      $set.text = text;
    } else {
      $unset.text = 1;
    }
    if (images.length) {
      $set.images = images;
    } else {
      $unset.images = 1;
    }
    const update = Object.keys($unset).length ? { $set, $unset } : { $set };
    const saved = await this.guidanceModel.findOneAndUpdate({ dataSourceKey: key }, update, {
      new: true,
      upsert: true,
      lean: true,
    });
    return this.toGuidanceDto(saved);
  }

  /**
   * Uploads a picture for the guidance (FDPG-28). It shows on page 3 once the guidance is saved with it. PNG, JPEG
   * or SVG, read from the content, at most 2 MB; an SVG is cleaned before it is stored.
   */
  async uploadGuidanceImage(
    rawKey: string,
    file: Express.Multer.File | undefined,
    user: IRequestUser,
  ): Promise<TextImageUploadedDto> {
    const key = await this.loadMethodAKey(rawKey);
    return this.textImageService.store(TextImageKind.VariableGuidance, file, user, key);
  }

  /** A picture uploaded for this data source's guidance, saved or not: the editor shows it before the save. */
  async readGuidanceImage(rawKey: string, imageId: string): Promise<TextImageFile> {
    const key = await this.loadMethodAKey(rawKey);
    return this.textImageService.read(TextImageKind.VariableGuidance, imageId, key);
  }

  /**
   * A picture of the saved guidance, as researchers read it on page 3. A picture that was uploaded but never saved
   * with the guidance, or was removed from it, is not served. The caller has already established that researchers
   * may see the data source.
   */
  async readOfferedGuidanceImage(rawKey: string, imageId: string): Promise<TextImageFile> {
    const key = normalizeDataSourceKey(rawKey);
    const guidance = await this.guidanceModel.findOne({ dataSourceKey: key }).lean();
    if (!guidance?.images?.some((image) => image.imageId === imageId)) {
      throw new NotFoundException('No such picture');
    }
    return this.textImageService.read(TextImageKind.VariableGuidance, imageId, key);
  }

  /**
   * Checks the pictures of the guidance: each was uploaded for this data source, appears once, and has its
   * alternative text in German and English (FDPG-28, as for the guide's pictures). The guidance goes through no
   * release, so the check runs on the save.
   */
  private async cleanGuidanceImages(
    key: string,
    images: NonNullable<VariableGuidanceUpdateDto['images']>,
  ): Promise<VariableGuidanceImage[]> {
    const cleaned = images.map((image, index) => {
      const alt = { de: cleanPlainText(image.alt?.de), en: cleanPlainText(image.alt?.en) };
      if (!alt.de || !alt.en) {
        throw new BadRequestException(`Picture ${index + 1}: give the alternative text in German and English`);
      }
      return { imageId: image.imageId, alt };
    });
    const ids = cleaned.map((image) => image.imageId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('A picture appears twice');
    }
    await this.textImageService.assertKnown(TextImageKind.VariableGuidance, ids, key);
    return cleaned;
  }

  /**
   * Stores an uploaded template and reads its header row. The shared upload check and the malware scan run
   * before anything is kept; the file is read only after it has passed them, and a workbook that turns out to
   * carry macros is removed again.
   *
   * A new upload replaces the open template. While one waits for release the upload is refused: the waiting
   * file is the one Admin is reviewing.
   */
  async upload(
    rawKey: string,
    file: Express.Multer.File | undefined,
    user: IRequestUser,
  ): Promise<ConfigTemplateGetDto> {
    const key = await this.loadMethodAKey(rawKey);
    if (!file?.buffer) {
      throw new BadRequestException('No file uploaded');
    }
    const existing = await this.findWithStatus(key);
    if (existing.some((template) => template.status === TemplateStatus.Pending)) {
      throw new ConflictException(
        'A template of this data source is waiting for release. Upload a new one once Admin has released it or ' +
          'sent it back.',
      );
    }

    const blobName = `${TEMPLATE_BLOB_PREFIX}/${uuidv4()}`;
    await this.storageService.uploadFile(blobName, file, user, ConfigUpload.VariableTemplate);

    let format: Awaited<ReturnType<typeof readTemplateFormat>>;
    try {
      format = await readTemplateFormat(file.buffer, file.mimetype);
    } catch (error) {
      await this.removeBlob(blobName, key);
      throw error;
    }

    let created: ConfigTemplateDocument;
    try {
      created = await this.templateModel.create({
        dataSourceKey: key,
        fileName: file.originalname,
        fileSize: file.size ?? file.buffer.length,
        mimetype: file.mimetype as SupportedMimetype,
        blobName,
        fdpgFormat: format.fdpgFormat,
        columns: format.columns,
        uploadedBy: user.userId,
        uploadedAt: new Date(),
      });
    } catch (error) {
      // Nothing points at the file if the document was not written, so it goes with the failure.
      await this.removeBlob(blobName, key);
      throw error;
    }

    await this.removeOpen(
      key,
      existing.filter((template) => OPEN_STATUSES.includes(template.status)),
    );
    return this.toDto({ ...created.toObject(), status: TemplateStatus.Draft });
  }

  /** "Discard": removes a template that was never released, with its file. */
  async discard(rawKey: string, id: string): Promise<void> {
    const key = await this.loadMethodAKey(rawKey);
    const template = await this.loadWithStatus(key, id);
    if (!OPEN_STATUSES.includes(template.status)) {
      throw new ConflictException(`A template that is ${template.status} cannot be discarded`);
    }
    await this.removeOpen(key, [template]);
  }

  /** The file of one template version, for the DataSourceAdmin and for Admin's review. */
  async download(rawKey: string, id: string): Promise<TemplateDownload> {
    const key = await this.loadMethodAKey(rawKey);
    const template = await this.loadWithStatus(key, id);
    return this.readBlob(template);
  }

  /**
   * "Request release" with a change note: a `TEMPLATE` request in `config-releases` (minimal release). Refused
   * for a template that is not open and while another template of the data source waits.
   */
  async requestRelease(
    rawKey: string,
    id: string,
    changeNote: LocalizedTextDto,
    user: Pick<IRequestUser, 'userId'> & Partial<Pick<IRequestUser, 'fullName'>>,
  ): Promise<ConfigTemplateGetDto> {
    const key = await this.loadMethodAKey(rawKey);
    if (!hasLocalizedText(changeNote)) {
      throw new BadRequestException('A release request needs a change note in German or English');
    }
    const template = await this.loadWithStatus(key, id);
    if (!OPEN_STATUSES.includes(template.status)) {
      throw new ConflictException(`A template that is ${template.status} cannot be requested for release`);
    }

    const request = await this.configReleaseService.create({
      dataSourceKey: key,
      kind: ConfigReleaseKind.Template,
      targetId: String(template._id),
      changeNote,
      requestedBy: user.userId,
      requestedByName: user.fullName,
    });

    // There is no transaction on a single MongoDB node: a replacing upload may have removed the template
    // between the read above and the request. The request is taken back so nothing waits for a file that is gone.
    const stillThere = await this.templateModel.exists({ _id: template._id, dataSourceKey: key });
    if (!stillThere) {
      await this.configReleaseService.deleteById(String(request._id));
      throw new ConflictException('The template was replaced in the meantime');
    }
    return this.toDto({ ...template, status: TemplateStatus.Pending, releaseRequest: request });
  }

  /**
   * Admin's release, called by the minimal release once it has claimed the request. The number is the data
   * source's highest so far plus one; the unique index on `{dataSourceKey, version}` is the real guard, because
   * the read that picks the number is not one.
   */
  async release(request: ConfigRelease): Promise<number> {
    const key = request.dataSourceKey;
    const version = (await this.findNextVersions([key])).get(key);
    try {
      const released = await this.templateModel
        .findOneAndUpdate(
          { _id: request.targetId, dataSourceKey: key, version: { $exists: false } },
          { $set: { version } },
          { new: true, lean: true },
        )
        .exec();
      if (!released) {
        throw new ConflictException('The template of this request is not waiting for release');
      }
      return version;
    } catch (error) {
      if (error instanceof mongo.MongoServerError && error.code === 11000) {
        throw new ConflictException(`Version ${version} of ${key} was given out in the meantime. Try again.`);
      }
      throw error;
    }
  }

  /** The template a request points at, for Admin's review. */
  async findTarget(request: ConfigRelease): Promise<ConfigTemplateGetDto | undefined> {
    return (await this.findByIds([request.targetId])).get(request.targetId);
  }

  /** The templates behind a whole page of release requests, by id; one that is gone is simply not in the map. */
  async findByIds(targetIds: string[]): Promise<Map<string, ConfigTemplateGetDto>> {
    const ids = [...new Set(targetIds)].filter((id) => isValidObjectId(id));
    if (ids.length === 0) {
      return new Map();
    }
    const templates = await this.templateModel.find({ _id: { $in: ids } }).lean();
    const byKey = new Map<string, ConfigTemplate[]>();
    for (const template of templates) {
      byKey.set(template.dataSourceKey, [...(byKey.get(template.dataSourceKey) ?? []), template]);
    }
    // The subset asked for says nothing about which version is the current one, so the highest version of the
    // whole data source is read: a template released long ago must still read as retired.
    const nextVersions = await this.findNextVersions([...byKey.keys()]);
    const found = new Map<string, ConfigTemplateGetDto>();
    for (const [key, ofKey] of byKey) {
      for (const template of await this.withStatus(key, ofKey, (nextVersions.get(key) ?? 1) - 1)) {
        found.set(String(template._id), this.toDto(template));
      }
    }
    return found;
  }

  /** The number the next release gives each data source: its highest template version so far plus one. */
  async findNextVersions(keys: string[]): Promise<Map<string, number>> {
    const wanted = [...new Set(keys)];
    if (wanted.length === 0) {
      return new Map();
    }
    const rows = await this.templateModel.aggregate<{ _id: string; version: number }>([
      { $match: { dataSourceKey: { $in: wanted }, version: { $type: 'number' } } },
      { $group: { _id: '$dataSourceKey', version: { $max: '$version' } } },
    ]);
    const highest = new Map(rows.map((row) => [row._id, row.version]));
    return new Map(wanted.map((key) => [key, (highest.get(key) ?? 0) + 1]));
  }

  /**
   * The released template of a data source researchers can choose, with its guidance. The caller has already
   * established that researchers may see the data source; nothing waiting or sent back is ever served here.
   */
  async findReleased(rawKey: string): Promise<OfferedTemplateDto | undefined> {
    const key = normalizeDataSourceKey(rawKey);
    const released = await this.findReleasedTemplate(key);
    if (!released) {
      return undefined;
    }
    const [guidance, request] = await Promise.all([
      this.guidanceModel.findOne({ dataSourceKey: key }).lean(),
      this.configReleaseModel
        .findOne({
          dataSourceKey: key,
          kind: ConfigReleaseKind.Template,
          targetId: String(released._id),
          status: ConfigReleaseStatus.Released,
        })
        .lean(),
    ]);
    return {
      dataSourceKey: key,
      version: released.version,
      fileName: released.fileName,
      fileSize: released.fileSize,
      mimetype: released.mimetype,
      fdpgFormat: released.fdpgFormat,
      columns: released.columns ?? [],
      releasedAt: request?.decidedAt ?? released.updatedAt ?? released.uploadedAt,
      guidance: this.toGuidanceDto(guidance),
    };
  }

  /** The released template's file, as researchers download it. */
  async downloadReleased(rawKey: string): Promise<TemplateDownload> {
    const key = normalizeDataSourceKey(rawKey);
    const released = await this.findReleasedTemplate(key);
    if (!released) {
      throw new NotFoundException(`${key} has no released template`);
    }
    return this.readBlob(released);
  }

  /** The highest released version of a data source, which is the one researchers download. */
  private async findReleasedTemplate(key: string): Promise<ConfigTemplate | undefined> {
    const released = await this.templateModel
      .findOne({ dataSourceKey: key, version: { $type: 'number' } })
      .sort({ version: -1 })
      .lean();
    return released ?? undefined;
  }

  private async readBlob(template: ConfigTemplate): Promise<TemplateDownload> {
    const stream = await this.storageService.getObject(template.blobName);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    return { buffer: Buffer.concat(chunks), fileName: template.fileName, mimetype: template.mimetype };
  }

  /** Removes open templates with their files. A template that was asked for release in the meantime stays. */
  private async removeOpen(key: string, templates: TemplateWithStatus[]): Promise<void> {
    for (const template of templates) {
      const requested = await this.configReleaseModel.exists({
        dataSourceKey: key,
        kind: ConfigReleaseKind.Template,
        targetId: String(template._id),
        status: { $in: [ConfigReleaseStatus.Pending, ConfigReleaseStatus.Released] },
      });
      if (requested) {
        continue;
      }
      const removed = await this.templateModel.deleteOne({
        _id: template._id,
        dataSourceKey: key,
        version: { $exists: false },
      });
      if (removed.deletedCount) {
        await this.removeBlob(template.blobName, key);
      }
    }
  }

  /** Removes a file nothing points at any more. A file left in storage is waste, never a wrong answer. */
  private async removeBlob(blobName: string, key: string): Promise<void> {
    await this.storageService.deleteBlob(blobName).catch((error) => {
      this.logger.warn(`Template file ${blobName} of ${key} could not be removed: ${String(error)}`);
    });
  }

  private async findWithStatus(key: string): Promise<TemplateWithStatus[]> {
    const templates = await this.templateModel.find({ dataSourceKey: key }).lean();
    return this.withStatus(key, templates);
  }

  private async loadWithStatus(key: string, id: string): Promise<TemplateWithStatus> {
    const template = isValidObjectId(id)
      ? (await this.findWithStatus(key)).find((candidate) => String(candidate._id) === id)
      : undefined;
    if (!template) {
      throw new NotFoundException(`No template ${id} for ${key}`);
    }
    return template;
  }

  /**
   * The status of each template. A template that carries a version was released: it is the current one while no
   * higher version exists, and retired once one does. Anything else takes its status from its requests.
   */
  private async withStatus(
    key: string,
    templates: ConfigTemplate[],
    highestOfKey?: number,
  ): Promise<TemplateWithStatus[]> {
    if (!templates.length) {
      return [];
    }
    const requests = await this.configReleaseModel
      .find({ dataSourceKey: key, kind: ConfigReleaseKind.Template })
      .lean();
    const byTarget = new Map<string, ConfigRelease[]>();
    for (const request of requests) {
      byTarget.set(request.targetId, [...(byTarget.get(request.targetId) ?? []), request]);
    }
    const highest = highestOfKey ?? Math.max(0, ...templates.map((template) => template.version ?? 0));

    return templates.map((template) => {
      const own = (byTarget.get(String(template._id)) ?? []).sort(
        (a, b) => new Date(a.requestedAt).getTime() - new Date(b.requestedAt).getTime(),
      );
      const latest = own[own.length - 1];
      let status: TemplateStatus;
      if (template.version !== undefined && template.version !== null) {
        status = template.version === highest ? TemplateStatus.Released : TemplateStatus.Retired;
      } else if (own.some((request) => request.status === ConfigReleaseStatus.Pending)) {
        status = TemplateStatus.Pending;
      } else if (latest?.status === ConfigReleaseStatus.SentBack) {
        status = TemplateStatus.SentBack;
      } else {
        status = TemplateStatus.Draft;
      }
      return { ...template, status, releaseRequest: latest };
    });
  }

  /** The key of a Method A data source; 404 without a record, 409 for another method. */
  private async loadMethodAKey(rawKey: string): Promise<string> {
    const key = normalizeDataSourceKey(rawKey);
    const record = await this.dataSourceConfigService.findByKey(key);
    if (!record) {
      throw new NotFoundException(`No configured data source with the key ${key}`);
    }
    if (record.variableMethod !== VariableMethod.A) {
      throw new ConflictException(`${key} does not use a template file (Method A)`);
    }
    return key;
  }

  private toGuidanceDto(guidance?: VariableGuidance | null): VariableGuidanceGetDto {
    return {
      text: guidance?.text,
      ...(guidance?.images?.length
        ? {
            images: guidance.images.map((image) => ({
              imageId: image.imageId,
              alt: { de: image.alt?.de, en: image.alt?.en },
            })),
          }
        : {}),
      updatedAt: guidance?.updatedAt,
      updatedBy: guidance?.updatedBy,
    };
  }

  private toRequestDto(request?: ConfigRelease): ConfigTemplateReleaseRequestDto | undefined {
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

  private toDto(template: TemplateWithStatus): ConfigTemplateGetDto {
    return {
      _id: String(template._id),
      dataSourceKey: template.dataSourceKey,
      fileName: template.fileName,
      fileSize: template.fileSize,
      mimetype: template.mimetype,
      fdpgFormat: template.fdpgFormat,
      columns: template.columns ?? [],
      version: template.version,
      status: template.status,
      uploadedAt: template.uploadedAt,
      uploadedBy: template.uploadedBy,
      releaseRequest: this.toRequestDto(template.releaseRequest),
    };
  }
}
