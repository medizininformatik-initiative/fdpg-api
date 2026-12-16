import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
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
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { checkUpload } from 'src/shared/utils/check-upload.util';
import { AntivirusService } from '../antivirus/antivirus.service';

/** Names the banner logo in the upload log. The file is never stored under a key of its own. */
const ALERT_LOGO_OBJECT_NAME = 'config/alert/logo';

@Injectable()
export class AdminConfigService {
  private readonly logger = new Logger(AdminConfigService.name);

  constructor(
    @InjectModel(TermsConfig.name)
    private termsConfigModel: Model<TermsConfigDocument>,

    @InjectModel(DataPrivacyConfig.name)
    private dataPrivacyConfigModel: Model<DataPrivacyConfigDocument>,

    @InjectModel(AlertConfig.name)
    private alertConfigModel: Model<AlertConfigDocument>,
    private storageService: StorageService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private antivirusService: AntivirusService,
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
    // Image content in the request body is never stored: no upload check has seen it, and the
    // alert config is served to every signed-in user. An empty value is the exception, because it
    // carries no content at all and is how the client asks for the stored logo to be removed.
    const { logoBase64: bodyLogo, ...alertFields } = alertConfig;

    const updateData: Record<string, unknown> = {
      ...alertFields,
      updatedAt: new Date(),
      type: ConfigType.Alert,
    };
    const unsetData: Record<string, 1> = {};

    if (logo) {
      // The logo is encoded into this document rather than stored as an object, so the upload
      // policy has to be applied here: nothing on the storage path ever sees this file.
      await checkUpload(this.logger, logo, ConfigUpload.AlertBannerLogo, ALERT_LOGO_OBJECT_NAME);

      // Scanned before encoding. The purpose decides what an outage does: the logo is a path from
      // before Phase 1, so it follows the proposal uploads' setting (S8).
      await this.antivirusService.assertFileIsAcceptable(logo, {
        context: ALERT_LOGO_OBJECT_NAME,
        purpose: ConfigUpload.AlertBannerLogo,
      });

      updateData.logoBase64 = `data:${logo.mimetype};base64,${logo.buffer.toString('base64')}`;
    } else if (bodyLogo === '') {
      // Mongoose strips an undefined value out of a $set, so removal needs an explicit $unset.
      unsetData.logoBase64 = 1;
    }

    // Simply overwrite the database record - no file cleanup needed for base64
    const update = unsetData.logoBase64 ? { $set: updateData, $unset: unsetData } : { $set: updateData };
    await this.alertConfigModel.updateOne({ type: ConfigType.Alert }, update, { upsert: true });
  }

  async invalidateCaches(): Promise<void> {
    await this.cacheManager.clear();
  }
}
