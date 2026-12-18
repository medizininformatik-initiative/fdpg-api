import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { ConfigTemplateModule } from '../config-template/config-template.module';
import { WaveFile, WaveFileSchema } from '../data-dictionary/schema/wave-file.schema';
import { FormDefinitionModule } from '../form-definition/form-definition.module';
import { ConfigReleaseController } from './config-release.controller';
import { ConfigReleaseService } from './config-release.service';
import { ConfigRelease, ConfigReleaseSchema } from './schema/config-release.schema';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ConfigRelease.name, schema: ConfigReleaseSchema },
      // The review reads the check report of a wave file and refuses to release a file whose check failed.
      { name: WaveFile.name, schema: WaveFileSchema },
    ]),
    // The release of a form version is the form module's; its request is created here. The two call each other.
    forwardRef(() => FormDefinitionModule),
    // The template's own module gives the release its version and the review its file. The two call each other.
    forwardRef(() => ConfigTemplateModule),
  ],
  controllers: [ConfigReleaseController],
  providers: [ConfigReleaseService],
  exports: [ConfigReleaseService],
})
export class ConfigReleaseModule {}
