import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { LocalizedText, LocalizedTextSchema } from 'src/shared/schema/localized-text.schema';
import { Version, VersionSchema } from 'src/shared/schema/version.schema';

/** One statement as the researcher confirmed it: the wording of the version shown on page 9. */
@Schema({ _id: false })
export class ConfirmedStatement {
  @Prop({ type: String, required: true })
  statementId: string;

  /** Formatted text, as cleaned by the guide module. */
  @Prop({ type: LocalizedTextSchema, required: true })
  text: LocalizedText;
}

export const ConfirmedStatementSchema = SchemaFactory.createForClass(ConfirmedStatement);

/**
 * The final-check statements confirmed at one hand-in of an application to a configured data source (FDPG-6).
 * Every hand-in adds one entry; an entry never changes.
 */
@Schema({ _id: false })
export class FinalCheckConfirmation {
  /** The application version this hand-in created. */
  @Prop({ type: VersionSchema, required: true })
  proposalVersion: Version;

  /** The released version of the guide page and statements shown on page 9. */
  @Prop({ type: Number, required: true })
  guideVersion: number;

  @Prop({ type: [ConfirmedStatementSchema], default: [] })
  statements: ConfirmedStatement[];

  @Prop({ type: Date, required: true })
  confirmedAt: Date;

  /** The user id of the researcher who handed in. */
  @Prop({ type: String, required: true })
  confirmedBy: string;
}

export const FinalCheckConfirmationSchema = SchemaFactory.createForClass(FinalCheckConfirmation);
