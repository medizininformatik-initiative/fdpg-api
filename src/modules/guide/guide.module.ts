import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { StorageModule } from '../storage/storage.module';
import { GuideController } from './guide.controller';
import { GuideService } from './guide.service';
import { TextImage, TextImageSchema } from './images/text-image.schema';
import { TextImageService } from './images/text-image.service';
import { GuideVersion, GuideVersionSchema } from './schema/guide-version.schema';

/**
 * The guide page and the final-check statements (FDPG-6). The proposal module uses it for the hand-in check. It also
 * keeps the pictures of the guide and of the guidance for researchers (FDPG-28), which the template module uses.
 */
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: GuideVersion.name, schema: GuideVersionSchema },
      { name: TextImage.name, schema: TextImageSchema },
    ]),
    StorageModule,
  ],
  controllers: [GuideController],
  providers: [GuideService, TextImageService],
  exports: [GuideService, TextImageService],
})
export class GuideModule {}
