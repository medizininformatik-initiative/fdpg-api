import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { LocalizedText, LocalizedTextSchema } from 'src/shared/schema/localized-text.schema';

export type VariableGuidanceDocument = VariableGuidance & Document;

/**
 * What the data source tells researchers about marking the template, shown on page 3 above the download.
 *
 * It applies as soon as it is saved: unlike the template file, it goes through no release. One document per
 * data source.
 */
@Schema({ collection: 'variable-guidance', timestamps: true, versionKey: false })
export class VariableGuidance {
  _id?: string;

  @Prop({ type: String, required: true, unique: true })
  dataSourceKey: string;

  /** Formatted text, cleaned before it is stored. */
  @Prop({ type: LocalizedTextSchema })
  text?: LocalizedText;

  @Prop({ type: String, required: true })
  updatedBy: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const VariableGuidanceSchema = SchemaFactory.createForClass(VariableGuidance);
