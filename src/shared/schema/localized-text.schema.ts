import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/** A text in German and English, as written by Admin or a DataSourceAdmin. */
@Schema({ _id: false })
export class LocalizedText {
  @Prop({ type: String })
  de?: string;

  @Prop({ type: String })
  en?: string;
}

export const LocalizedTextSchema = SchemaFactory.createForClass(LocalizedText);
