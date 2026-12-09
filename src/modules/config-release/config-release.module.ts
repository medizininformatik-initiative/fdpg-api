import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigReleaseController } from './config-release.controller';
import { ConfigReleaseService } from './config-release.service';
import { ConfigRelease, ConfigReleaseSchema } from './schema/config-release.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: ConfigRelease.name, schema: ConfigReleaseSchema }])],
  controllers: [ConfigReleaseController],
  providers: [ConfigReleaseService],
  exports: [ConfigReleaseService],
})
export class ConfigReleaseModule {}
