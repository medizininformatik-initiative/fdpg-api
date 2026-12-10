import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { DifeTypeOfUse } from '../../enums/dife-type-of-use.enum';

export type DifeVariableSelectionDataDocument = DifeVariableSelectionData & Document;

@Schema({ _id: false })
export class DifeVariableSelectionData {
  @Prop()
  typeOfUse?: DifeTypeOfUse;

  @Prop()
  typeOfUseExplanation?: string;
}
export const DifeVariableSelectionDataSchema = SchemaFactory.createForClass(DifeVariableSelectionData);

export type VariableSelectionDataDocument = VariableSelectionData & Document;

@Schema()
export class VariableSelectionData {
  // Legacy DIfE display (PHASE1-RULES decision 2)
  @Prop({
    type: DifeVariableSelectionDataSchema,
    default: {},
  })
  DIFE?: DifeVariableSelectionData;

  _id?: string;

  @Prop({
    type: Boolean,
    default: false,
  })
  isDone: boolean;
}
export const VariableSelectionDataSchema = SchemaFactory.createForClass(VariableSelectionData);
