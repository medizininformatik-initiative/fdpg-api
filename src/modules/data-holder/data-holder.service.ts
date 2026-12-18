import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { escapeRegExp } from 'lodash';
import { isValidObjectId, Model } from 'mongoose';
import { hasLocalizedText } from 'src/shared/dto/localized-text.dto';
import { LocalizedText } from 'src/shared/schema/localized-text.schema';
import { DataSource, DataSourceDocument } from '../data-source/schema/data-source.schema';
import { DataSourceStatus } from '../data-source/enum/data-source-status.enum';
import { DataSourceConfig, DataSourceConfigDocument } from '../data-source-config/schema/data-source-config.schema';
import { DataHolderCreateDto, DataHolderGetDto, DataHolderUsageDto } from './dto/data-holder.dto';
import { DataHolder, DataHolderDocument, DataHolderSource } from './schema/data-holder.schema';

@Injectable()
export class DataHolderService {
  constructor(
    @InjectModel(DataHolder.name) private readonly dataHolderModel: Model<DataHolderDocument>,
    @InjectModel(DataSourceConfig.name) private readonly dataSourceConfigModel: Model<DataSourceConfigDocument>,
    @InjectModel(DataSource.name) private readonly hubRecordModel: Model<DataSourceDocument>,
  ) {}

  /** Every data holder in the list, with what uses it (column "Used by", F1). */
  async findAll(): Promise<DataHolderGetDto[]> {
    const [holders, usage] = await Promise.all([
      this.dataHolderModel.find().sort({ 'name.en': 1, 'name.de': 1 }).lean(),
      this.usageById(),
    ]);
    return holders.map((holder) => this.toDto(holder, usage.get(String(holder._id))));
  }

  /**
   * Adds a data holder to the list. By hand, a name already in the list is refused (409). Taken over from a Hub
   * contributor, the organisation must be one of the record's contributors; if the list already has it, the
   * existing entry is returned, so Admin can choose it.
   */
  async create(dto: DataHolderCreateDto): Promise<DataHolderGetDto> {
    if (!hasLocalizedText(dto.name)) {
      throw new BadRequestException('A data holder needs a name in German or English');
    }
    const name = { de: dto.name.de?.trim() || undefined, en: dto.name.en?.trim() || undefined };
    const source = dto.source ?? DataHolderSource.Manual;
    if (source === DataHolderSource.Import) {
      throw new BadRequestException('Imported data holders come only from POST /data-holders/import');
    }
    const hubExternalIdentifier = dto.hubExternalIdentifier?.trim() || undefined;

    if (source === DataHolderSource.HubContributor) {
      await this.checkHubContributor(hubExternalIdentifier, name);
    }

    const existing = await this.findByName(name);
    if (existing) {
      if (source === DataHolderSource.HubContributor) {
        return this.toDto(existing);
      }
      throw new ConflictException('A data holder with this name is already in the list');
    }

    const created = await this.dataHolderModel.create({
      name,
      note: dto.note?.trim() || undefined,
      source,
      hubExternalIdentifier: source === DataHolderSource.HubContributor ? hubExternalIdentifier : undefined,
    });
    return this.toDto(created.toObject());
  }

  /** Removes a data holder that nothing uses (F1). One in use answers 409. */
  async remove(id: string): Promise<void> {
    if (!(await this.exists(id))) {
      throw new NotFoundException('The data holder is not in the list');
    }
    const usage = (await this.usageById()).get(id);
    if (usage && (usage.dataSourceKeys.length || usage.hubRecords.length)) {
      throw new ConflictException('The data holder is in use and cannot be removed');
    }
    await this.dataHolderModel.deleteOne({ _id: id });
  }

  /** True when the id names a data holder in the list. */
  async exists(id: string): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }
    return (await this.dataHolderModel.exists({ _id: id })) !== null;
  }

  /** The given data holders, as stored; unknown ids are left out (FDPG-57). */
  async findByIds(ids: string[]): Promise<DataHolder[]> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (!validIds.length) {
      return [];
    }
    return this.dataHolderModel.find({ _id: { $in: validIds } }).lean();
  }

  /**
   * Every data holder of the list with its name only, sorted by name. What a DataSourceAdmin may see of the list
   * when adding data holders to its data source: not who else uses them (FDPG-57).
   */
  async findAllNames(): Promise<{ _id: string; name: LocalizedText }[]> {
    const holders = await this.dataHolderModel.find({}, { name: 1 }).sort({ 'name.en': 1, 'name.de': 1 }).lean();
    return holders.map((holder) => ({ _id: String(holder._id), name: holder.name }));
  }

  /** The names of the given data holders, by id; unknown ids are left out (page 1, FDPG-26). */
  async findNames(ids: string[]): Promise<Map<string, LocalizedText>> {
    const validIds = [...new Set(ids)].filter((id) => isValidObjectId(id));
    if (!validIds.length) {
      return new Map();
    }
    const holders = await this.dataHolderModel.find({ _id: { $in: validIds } }, { name: 1 }).lean();
    return new Map(holders.map((holder) => [String(holder._id), holder.name]));
  }

  /** A contributor taken over must come from that Hub record, under the same name. */
  private async checkHubContributor(hubExternalIdentifier: string | undefined, name: { de?: string; en?: string }) {
    if (!hubExternalIdentifier) {
      throw new BadRequestException('A data holder taken over from the Hub needs the Hub record');
    }
    const record = await this.hubRecordModel
      .findOne({ externalIdentifier: hubExternalIdentifier }, { contributorOrganisations: 1 })
      .lean();
    if (!record) {
      throw new BadRequestException(`The Hub record ${hubExternalIdentifier} does not exist`);
    }
    const names = new Set((record.contributorOrganisations ?? []).map((organisation) => organisation.name));
    if (!(name.en && names.has(name.en)) && !(name.de && names.has(name.de))) {
      throw new BadRequestException('This organisation is not a contributor of the Hub record');
    }
  }

  /** The data holder whose English or German name equals one of the given names, ignoring case. */
  private async findByName(name: { de?: string; en?: string }): Promise<DataHolder | null> {
    const values = [...new Set([name.en, name.de].filter((value): value is string => !!value))];
    const patterns = values.map((value) => new RegExp(`^${escapeRegExp(value)}$`, 'i'));
    return this.dataHolderModel
      .findOne({ $or: [{ 'name.en': { $in: patterns } }, { 'name.de': { $in: patterns } }] })
      .lean();
  }

  /**
   * What uses each data holder: the data sources that name it, and the approved Hub records that chose it and
   * have no data source yet. Once a record has its data source, the data source's own list counts.
   */
  private async usageById(): Promise<Map<string, DataHolderUsageDto>> {
    const [configs, records] = await Promise.all([
      this.dataSourceConfigModel
        .find({}, { key: 1, firstDataHolderId: 1, dataHolderIds: 1, hubExternalIdentifier: 1 })
        .lean(),
      this.hubRecordModel
        .find(
          { status: DataSourceStatus.APPROVED, 'dataHolderIds.0': { $exists: true } },
          {
            externalIdentifier: 1,
            dataHolderIds: 1,
          },
        )
        .lean(),
    ]);

    const usage = new Map<string, DataHolderUsageDto>();
    const entry = (id: string) => {
      if (!usage.has(id)) {
        usage.set(id, { dataSourceKeys: [], hubRecords: [] });
      }
      return usage.get(id);
    };

    for (const config of configs) {
      for (const id of new Set([config.firstDataHolderId, ...(config.dataHolderIds ?? [])].filter(Boolean))) {
        entry(id).dataSourceKeys.push(config.key);
      }
    }
    const linked = new Set(configs.map((config) => config.hubExternalIdentifier).filter(Boolean));
    for (const record of records) {
      if (linked.has(record.externalIdentifier)) {
        continue;
      }
      for (const id of new Set(record.dataHolderIds)) {
        entry(id).hubRecords.push(record.externalIdentifier);
      }
    }
    return usage;
  }

  private toDto(holder: DataHolder, usedBy?: DataHolderUsageDto): DataHolderGetDto {
    return {
      _id: String(holder._id),
      name: holder.name,
      note: holder.note,
      source: holder.source,
      hubExternalIdentifier: holder.hubExternalIdentifier,
      importFileName: holder.importFileName,
      importScanned: holder.importScanned,
      createdAt: holder.createdAt,
      usedBy: usedBy ?? { dataSourceKeys: [], hubRecords: [] },
    };
  }
}
