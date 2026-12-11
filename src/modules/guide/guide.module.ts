import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { GuideController } from './guide.controller';
import { GuideService } from './guide.service';
import { GuideVersion, GuideVersionSchema } from './schema/guide-version.schema';

/** The guide page and the final-check statements (FDPG-6). The proposal module uses it for the hand-in check. */
@Module({
  imports: [MongooseModule.forFeature([{ name: GuideVersion.name, schema: GuideVersionSchema }])],
  controllers: [GuideController],
  providers: [GuideService],
  exports: [GuideService],
})
export class GuideModule {}
