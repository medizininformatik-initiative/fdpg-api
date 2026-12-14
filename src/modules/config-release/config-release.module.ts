import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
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
  ],
  controllers: [ConfigReleaseController],
  providers: [ConfigReleaseService],
  exports: [ConfigReleaseService],
})
export class ConfigReleaseModule {}
