import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DataSourceConfigModule } from '../data-source-config/data-source-config.module';
import { FormDefinitionController } from './form-definition.controller';
import { FormDefinitionService } from './form-definition.service';
import { FormDefinition, FormDefinitionSchema } from './schema/form-definition.schema';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: FormDefinition.name, schema: FormDefinitionSchema }]),
    DataSourceConfigModule,
  ],
  controllers: [FormDefinitionController],
  providers: [FormDefinitionService],
  exports: [FormDefinitionService],
})
export class FormDefinitionModule {}
