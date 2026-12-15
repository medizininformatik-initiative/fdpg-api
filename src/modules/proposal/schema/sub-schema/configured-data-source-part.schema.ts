import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';
import { WaveSelection, WaveSelectionSchema } from './wave-selection.schema';

/**
 * The part of an application that belongs to one configured data source (FDPG-7). Optional: MII and DIfE
 * applications never have it, and old applications are not back-filled (`PHASE1-RULES.md` decision 15).
 * Basic fields keep today's storage; this part holds only the data source's own answers.
 */
@Schema({ _id: false })
export class ConfiguredDataSourcePart {
  /** Key of the configured data source. */
  @Prop({ type: String, required: true })
  key: string;

  /** The released form version the application started with. */
  @Prop({ type: Number, required: true })
  formVersion: number;

  /** Answers by field id (`FormElement.fieldId`). */
  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  answers: Record<string, unknown>;

  /** Method B only: the variables chosen per wave (FDPG-32). Absent on other data sources and on old applications. */
  @Prop({ type: [WaveSelectionSchema], default: undefined })
  waveSelections?: WaveSelection[];
}

export const ConfiguredDataSourcePartSchema = SchemaFactory.createForClass(ConfiguredDataSourcePart);
