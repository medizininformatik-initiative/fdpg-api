import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DataHolderController } from './data-holder.controller';
import { DataHolderImportService } from './data-holder-import.service';
import { DataHolderService } from './data-holder.service';
import { DataHolder, DataHolderSchema } from './schema/data-holder.schema';
import { DataSource, DataSourceSchema } from '../data-source/schema/data-source.schema';
import { DataSourceConfig, DataSourceConfigSchema } from '../data-source-config/schema/data-source-config.schema';

@Module({
  // The data-source and Hub record models are read here for "Used by" and the contributor check. Registering them
  // again (instead of importing their modules) keeps the module graph free of cycles: both modules import this one.
  imports: [
    MongooseModule.forFeature([
      { name: DataHolder.name, schema: DataHolderSchema },
      { name: DataSourceConfig.name, schema: DataSourceConfigSchema },
      { name: DataSource.name, schema: DataSourceSchema },
    ]),
  ],
  controllers: [DataHolderController],
  providers: [DataHolderService, DataHolderImportService],
  exports: [DataHolderService],
})
export class DataHolderModule {}
