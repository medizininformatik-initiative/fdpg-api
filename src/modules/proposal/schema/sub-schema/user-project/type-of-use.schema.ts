import { Document } from 'mongoose';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ProposalTypeOfUse } from '../../../enums/proposal-type-of-use.enum';
import { DIFEProposalTypeOfUse, PseudonymizationInfoOptions } from '../../../enums/proposal-type-of-use.enum';

export type TypeOfUseDocument = TypeOfUse & Document;

@Schema({ _id: true })
export class TypeOfUse {
  @Prop([String])
  usage: ProposalTypeOfUse[];

  // Legacy DIfE display (PHASE1-RULES decision 2)
  @Prop([String])
  difeUsage: DIFEProposalTypeOfUse[];

  @Prop()
  dataPrivacyExtra?: string;

  @Prop()
  targetFormat?: string;
  @Prop()
  targetFormatOther?: string;

  @Prop([String])
  pseudonymizationInfo: PseudonymizationInfoOptions[];

  @Prop({
    type: Object,
    of: String,
  })
  pseudonymizationInfoTexts: Record<PseudonymizationInfoOptions, string>;

  _id: string;

  @Prop({
    type: Boolean,
    default: false,
  })
  isDone: boolean;
}

export const TypeOfUseSchema = SchemaFactory.createForClass(TypeOfUse);
