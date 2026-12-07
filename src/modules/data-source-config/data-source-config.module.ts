import { Module } from '@nestjs/common';
import { DataSourceConfigController } from './data-source-config.controller';

@Module({
  controllers: [DataSourceConfigController],
})
export class DataSourceConfigModule {}
