import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigReleaseModule } from '../config-release/config-release.module';
import { ConfigRelease, ConfigReleaseSchema } from '../config-release/schema/config-release.schema';
import { DataSourceConfigModule } from '../data-source-config/data-source-config.module';
import { GuideModule } from '../guide/guide.module';
import { ProposalModule } from '../proposal/proposal.module';
import { StorageModule } from '../storage/storage.module';
import { ConfigTemplateController } from './config-template.controller';
import { OfferedTemplateController } from './offered-template.controller';
import { ConfigTemplate, ConfigTemplateSchema } from './schema/config-template.schema';
import { VariableGuidance, VariableGuidanceSchema } from './schema/variable-guidance.schema';
import { ConfigTemplateService } from './service/config-template.service';
import { VariableSelectionService } from './service/variable-selection.service';
import { VariableSelectionController } from './variable-selection.controller';

/** Method A templates: the data source's versions, and page 3's download and marked file. */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ConfigTemplate.name, schema: ConfigTemplateSchema },
      { name: VariableGuidance.name, schema: VariableGuidanceSchema },
      // The status of a template is read from its requests; "Request release" creates one through ConfigReleaseService.
      { name: ConfigRelease.name, schema: ConfigReleaseSchema },
    ]),
    // The release of a template is this module's; its request is created in the other. The two call each other.
    forwardRef(() => ConfigReleaseModule),
    DataSourceConfigModule,
    // ProposalModule reaches this module through FormDefinitionModule and ConfigReleaseModule.
    forwardRef(() => ProposalModule),
    StorageModule,
    // The pictures of the guidance are kept with the guide's pictures (FDPG-28).
    GuideModule,
  ],
  controllers: [ConfigTemplateController, OfferedTemplateController, VariableSelectionController],
  providers: [ConfigTemplateService, VariableSelectionService],
  exports: [ConfigTemplateService],
})
export class ConfigTemplateModule {}
