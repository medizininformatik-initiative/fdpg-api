import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigRelease, ConfigReleaseSchema } from '../config-release/schema/config-release.schema';
import { DataSourceConfigModule } from '../data-source-config/data-source-config.module';
import { DataDictionaryController } from './data-dictionary.controller';
import { WaveFile, WaveFileSchema } from './schema/wave-file.schema';
import { DataDictionaryService } from './service/data-dictionary.service';

/** Method B data dictionaries (F3, FDPG-30). */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: WaveFile.name, schema: WaveFileSchema },
      // "Request release" writes a WAVE_FILE request; the status of a file is read from its requests.
      { name: ConfigRelease.name, schema: ConfigReleaseSchema },
    ]),
    DataSourceConfigModule,
  ],
  controllers: [DataDictionaryController],
  providers: [DataDictionaryService],
})
export class DataDictionaryModule {}
