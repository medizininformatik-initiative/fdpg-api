import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { DifeSelectionOfCasesEntries } from '../../enums/dife-selection-of-cases.enum';
import { Document } from 'mongoose';

export type SelectionOfCasesDocument = SelectionOfCases & Document;

// Legacy DIfE display (PHASE1-RULES decision 2)
@Schema({ _id: false })
export class DifeSelectionOfCases {
  @Prop()
  selectedCases: DifeSelectionOfCasesEntries[];

  @Prop()
  otherExplanation?: string;
}

export const DifeSelectionOfCasesSchema = SchemaFactory.createForClass(DifeSelectionOfCases);

@Schema()
export class SelectionOfCases {
  // Legacy DIfE display (PHASE1-RULES decision 2)
  @Prop({ type: DifeSelectionOfCasesSchema })
  difeSelectionOfCases?: DifeSelectionOfCases;

  _id?: string;

  @Prop({
    type: Boolean,
    default: false,
  })
  isDone: boolean;
}

export const SelectionOfCasesSchema = SchemaFactory.createForClass(SelectionOfCases);
