import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, mongo } from 'mongoose';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { DataHolderService } from 'src/modules/data-holder/data-holder.service';
import {
  BUILT_IN_HUB_RECORDS,
  DATA_SOURCE_KEY_REGEX,
  normalizeDataSourceKey,
  RESERVED_DATA_SOURCE_KEYS,
} from 'src/shared/constants/data-source-key.constants';
import { hasLocalizedText } from 'src/shared/dto/localized-text.dto';
import { DataSourceConfigCreateDto, DataSourceConfigGetDto } from '../dto/data-source-config.dto';
import { DataSourceConfigStatus } from '../enum/data-source-config.enum';
import { DataSourceConfig, DataSourceConfigDocument } from '../schema/data-source-config.schema';

/** The records of configured data sources (F1). */
@Injectable()
export class DataSourceConfigService {
  constructor(
    @InjectModel(DataSourceConfig.name) private readonly configModel: Model<DataSourceConfigDocument>,
    private readonly dataHolderService: DataHolderService,
  ) {}

  async findAll(): Promise<DataSourceConfigGetDto[]> {
    const records = await this.configModel.find().sort({ key: 1 }).lean();
    return records.map((record) => this.toDto(record));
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

  async getByKey(rawKey: string): Promise<DataSourceConfigGetDto> {
    const found = await this.findByKey(rawKey);
    if (!found) {
      throw new NotFoundException(`No configured data source with the key ${normalizeDataSourceKey(rawKey)}`);
    }
    return found;
  }

  async create(dto: DataSourceConfigCreateDto): Promise<DataSourceConfigGetDto> {
    const key = normalizeDataSourceKey(dto.key);
    if (!DATA_SOURCE_KEY_REGEX.test(key)) {
      throw new BadRequestException(
        'The key needs 2 to 12 capital letters, digits or "_" and must start with a letter',
      );
    }
    if (RESERVED_DATA_SOURCE_KEYS.includes(key)) {
      throw new BadRequestException(`The key ${key} belongs to a data source built into FDPG`);
    }

    const shortName = dto.shortName?.trim();
    if (!shortName) {
      throw new BadRequestException('A data source needs a short name');
    }
    if (!hasLocalizedText(dto.name)) {
      throw new BadRequestException('A data source needs a name in German or English');
    }

    const hubExternalIdentifier = dto.hubExternalIdentifier?.trim() || undefined;
    if (hubExternalIdentifier && BUILT_IN_HUB_RECORDS[hubExternalIdentifier] === PlatformIdentifier.Mii) {
      throw new BadRequestException('The Health Study Hub record of MII cannot become a configured data source');
    }

    if (!(await this.dataHolderService.exists(dto.firstDataHolderId))) {
      throw new BadRequestException('The first data holder is not in the list of data holders');
    }

    try {
      const created = await this.configModel.create({
        key,
        shortName,
        name: { de: dto.name.de?.trim(), en: dto.name.en?.trim() },
        description: dto.description,
        hubExternalIdentifier,
        variableMethod: dto.variableMethod,
        firstDataHolderId: dto.firstDataHolderId,
        dataHolderIds: [dto.firstDataHolderId],
        status: DataSourceConfigStatus.InSetup,
      });
      return this.toDto(created.toObject());
    } catch (error) {
      if (error instanceof mongo.MongoServerError && error.code === 11000) {
        throw new ConflictException('The key or the Health Study Hub record already has a data source');
      }
      throw error;
    }
  }

  private toDto(record: DataSourceConfig): DataSourceConfigGetDto {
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
    };
  }
}
