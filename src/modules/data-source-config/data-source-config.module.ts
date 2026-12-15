import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DataHolderModule } from '../data-holder/data-holder.module';
import { ConfigRelease, ConfigReleaseSchema } from '../config-release/schema/config-release.schema';
import { ConfigTemplate, ConfigTemplateSchema } from '../config-template/schema/config-template.schema';
import { VariableGuidance, VariableGuidanceSchema } from '../config-template/schema/variable-guidance.schema';
import { WaveFile, WaveFileSchema } from '../data-dictionary/schema/wave-file.schema';
import { DataSourcesModule } from '../data-source/data-source.module';
import { FormDefinition, FormDefinitionSchema } from '../form-definition/schema/form-definition.schema';
import { UserModule } from '../user/user.module';
import { DataSourceConfigController } from './data-source-config.controller';
import { OfferedDataSourcesController } from './offered-data-sources.controller';
import { DataSourceConfig, DataSourceConfigSchema } from './schema/data-source-config.schema';
import { DataSourceConfigService } from './service/data-source-config.service';

@Module({
  imports: [
    // Form definitions, releases, wave files, templates and their guidance store the key: a key change rewrites
    // them. Their models are registered here because their modules import this one.
    MongooseModule.forFeature([
      { name: DataSourceConfig.name, schema: DataSourceConfigSchema },
      { name: FormDefinition.name, schema: FormDefinitionSchema },
      { name: ConfigRelease.name, schema: ConfigReleaseSchema },
      { name: WaveFile.name, schema: WaveFileSchema },
      { name: ConfigTemplate.name, schema: ConfigTemplateSchema },
      { name: VariableGuidance.name, schema: VariableGuidanceSchema },
    ]),
    DataHolderModule,
    DataSourcesModule,
    UserModule,
  ],
  controllers: [DataSourceConfigController, OfferedDataSourcesController],
  providers: [DataSourceConfigService],
  exports: [DataSourceConfigService],
})
export class DataSourceConfigModule {}
