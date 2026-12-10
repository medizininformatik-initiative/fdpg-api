import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigRelease, ConfigReleaseSchema } from '../config-release/schema/config-release.schema';
import { DataSourceConfigModule } from '../data-source-config/data-source-config.module';
import { DataDictionaryController } from './data-dictionary.controller';
import { WaveFile, WaveFileSchema } from './schema/wave-file.schema';
import { DataDictionaryService } from './service/data-dictionary.service';
import { LocalJsonUploadCheck, UPLOAD_CHECK } from './upload-check/upload-check.seam';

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
  // Seam until the shared upload check (FDPG-45, FDPG-46) is merged: see upload-check.seam.ts.
  providers: [DataDictionaryService, { provide: UPLOAD_CHECK, useClass: LocalJsonUploadCheck }],
})
export class DataDictionaryModule {}
