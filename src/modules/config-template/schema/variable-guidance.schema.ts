import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { LocalizedText, LocalizedTextSchema } from 'src/shared/schema/localized-text.schema';

/** A picture of the guidance (FDPG-28): the uploaded picture (`text-images`) and its alternative text. */
@Schema({ _id: false })
export class VariableGuidanceImage {
  @Prop({ type: String, required: true })
  imageId: string;

  /** Plain text, required in German and English. */
  @Prop({ type: LocalizedTextSchema, required: true })
  alt: LocalizedText;
}

export const VariableGuidanceImageSchema = SchemaFactory.createForClass(VariableGuidanceImage);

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

  /** The pictures page 3 shows below the text, in this order. */
  @Prop({ type: [VariableGuidanceImageSchema], default: undefined })
  images?: VariableGuidanceImage[];

  @Prop({ type: String, required: true })
  updatedBy: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const VariableGuidanceSchema = SchemaFactory.createForClass(VariableGuidance);
