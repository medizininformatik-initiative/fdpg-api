import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigReleaseModule } from '../config-release/config-release.module';
import { DataSourceConfigModule } from '../data-source-config/data-source-config.module';
import { FormDefinitionController } from './form-definition.controller';
import { FormDefinitionService } from './form-definition.service';
import { FormVersionService } from './form-version.service';
import { FormDefinition, FormDefinitionSchema } from './schema/form-definition.schema';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: FormDefinition.name, schema: FormDefinitionSchema }]),
    DataSourceConfigModule,
    // "Request release" creates the request there; the release of a form version comes back here.
    forwardRef(() => ConfigReleaseModule),
  ],
  controllers: [FormDefinitionController],
  providers: [FormDefinitionService, FormVersionService],
  exports: [FormDefinitionService, FormVersionService],
})
export class FormDefinitionModule {}
