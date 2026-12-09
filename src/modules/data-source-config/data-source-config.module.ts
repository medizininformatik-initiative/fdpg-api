import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DataHolderModule } from '../data-holder/data-holder.module';
import { DataSourceConfigController } from './data-source-config.controller';
import { DataSourceConfig, DataSourceConfigSchema } from './schema/data-source-config.schema';
import { DataSourceConfigService } from './service/data-source-config.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: DataSourceConfig.name, schema: DataSourceConfigSchema }]),
    DataHolderModule,
  ],
  controllers: [DataSourceConfigController],
  providers: [DataSourceConfigService],
  exports: [DataSourceConfigService],
})
export class DataSourceConfigModule {}
