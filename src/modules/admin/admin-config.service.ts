import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { plainToClass } from 'class-transformer';
import { Model } from 'mongoose';
import { DataPrivacyConfigCreateDto, DataPrivacyConfigGetDto } from './dto/data-privacy/data-privacy-config.dto';
import { AlertConfigCreateDto, AlertConfigGetDto } from './dto/alert/alert-config.dto';
import { TermsConfigGetDto } from './dto/terms/terms-config.dto';
import { ConfigType } from './enums/config-type.enum';
import { PlatformIdentifier } from './enums/platform-identifier.enum';
import { DataPrivacyConfig, DataPrivacyConfigDocument } from './schema/data-privacy/data-privacy-config.schema';
import { AlertConfig, AlertConfigDocument } from './schema/alert/alert-config.schema';
import { TermsConfig, TermsConfigDocument } from './schema/terms/terms-config.schema';
import { DataSourceDto } from './dto/data-source.dto';
import { StorageService } from '../storage/storage.service';
import { Cache } from 'node_modules/cache-manager/dist/index.cjs';
import { CACHE_MANAGER } from '@nestjs/cache-manager';

@Injectable()
export class AdminConfigService {
  constructor(
    @InjectModel(TermsConfig.name)
    private termsConfigModel: Model<TermsConfigDocument>,

    @InjectModel(DataPrivacyConfig.name)
    private dataPrivacyConfigModel: Model<DataPrivacyConfigDocument>,

    @InjectModel(AlertConfig.name)
    private alertConfigModel: Model<AlertConfigDocument>,
    private storageService: StorageService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
  ) {}

  async findTermsConfig(platform: PlatformIdentifier): Promise<TermsConfigGetDto> {
    const document = await this.termsConfigModel.findOne({ type: ConfigType.TermsDialog, platform });
    if (document) {
      const plain = document.toObject();
      return plainToClass(TermsConfigGetDto, plain);
    } else {
      throw new NotFoundException();
    }
  }

  async updateTermsConfig(platform: PlatformIdentifier, termsConfig: Partial<TermsConfig>): Promise<void> {
    termsConfig.updatedAt = new Date();
    termsConfig.platform = platform;
    termsConfig.type = ConfigType.TermsDialog;

    await this.termsConfigModel.updateOne(
      { type: ConfigType.TermsDialog, platform },
      { $set: termsConfig },
      { upsert: true },
    );
  }

  async getDataPrivacyConfig(platform: PlatformIdentifier): Promise<DataPrivacyConfigGetDto> {
    const document = await this.dataPrivacyConfigModel.findOne({ type: ConfigType.DataPrivacy, platform });
    if (document) {
      const plain = document.toObject();
      return plainToClass(DataPrivacyConfigGetDto, plain);
    } else {
      throw new NotFoundException();
    }
  }

  async updateDataPrivacyConfig(
    platform: PlatformIdentifier,
    dataPrivacyConfig: DataPrivacyConfigCreateDto,
  ): Promise<void> {
    await this.dataPrivacyConfigModel.updateOne(
      { type: ConfigType.DataPrivacy, platform },
      {
        $set: {
          ...dataPrivacyConfig,
          updatedAt: new Date(),
          platform: platform,
          type: ConfigType.DataPrivacy,
        },
      },
      { upsert: true },
    );
  }

  /**
   * The built-in data sources. MII is offered to new applications. DIfE stays in the list, marked `offered: false`,
   * only so old DIfE applications keep their title in the cart; no new application can take it (FDPG-26).
   */
  async getDataSources(): Promise<DataSourceDto> {
    const dataSources = {
      // Legacy DIfE display (PHASE1-RULES decision 2)
      [PlatformIdentifier.LegacyDife]: {
        title: 'proposal.dife_title',
        description: 'proposal.dife_description',
        externalLink: 'proposal.dife_link',
        offered: false,
      },
      [PlatformIdentifier.Mii]: {
        title: 'proposal.mii_title',
        description: 'proposal.mii_description',
        externalLink: 'proposal.mii_link',
        offered: true,
      },
    };

    return dataSources;
  }

  async getAlertConfig(): Promise<AlertConfigGetDto> {
    const document = await this.alertConfigModel.findOne({ type: ConfigType.Alert });

    if (document) {
      const plain = document.toObject();
      return plainToClass(AlertConfigGetDto, plain);
    } else {
      return plainToClass(AlertConfigGetDto, {
        logoBase64: undefined,
        isVisible: false,
        message: '',
      });
    }
  }

  async updateAlertConfig(alertConfig: AlertConfigCreateDto, logo: Express.Multer.File | undefined): Promise<void> {
    let logoBase64: string | undefined;

    if (logo) {
      // Convert uploaded file to base64
      logoBase64 = `data:${logo.mimetype};base64,${logo.buffer.toString('base64')}`;
    }

    const updateData: Record<string, unknown> = {
      ...alertConfig,
      updatedAt: new Date(),
      type: ConfigType.Alert,
    };

    if (logoBase64) {
      updateData.logoBase64 = logoBase64;
    } else if (alertConfig.logoBase64 === undefined) {
      updateData.logoBase64 = undefined;
    }

    // Simply overwrite the database record - no file cleanup needed for base64
    await this.alertConfigModel.updateOne({ type: ConfigType.Alert }, { $set: updateData }, { upsert: true });
  }

  async invalidateCaches(): Promise<void> {
    await this.cacheManager.clear();
  }
}
