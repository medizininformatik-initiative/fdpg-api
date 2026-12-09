import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DataHolderController } from './data-holder.controller';
import { DataHolderService } from './data-holder.service';
import { DataHolder, DataHolderSchema } from './schema/data-holder.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: DataHolder.name, schema: DataHolderSchema }])],
  controllers: [DataHolderController],
  providers: [DataHolderService],
  exports: [DataHolderService],
})
export class DataHolderModule {}
