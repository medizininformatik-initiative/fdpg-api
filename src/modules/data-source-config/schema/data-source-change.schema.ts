import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { LocalizedText, LocalizedTextSchema } from 'src/shared/schema/localized-text.schema';
import { DataSourceChangeAction, WithdrawnChoice } from '../enum/data-source-config.enum';

/** A person as the change log keeps them: the account id and the name at the time of the change. */
@Schema({ _id: false })
export class ChangedPerson {
  @Prop({ type: String, required: true })
  id: string;

  @Prop({ type: String })
  name?: string;
}

export const ChangedPersonSchema = SchemaFactory.createForClass(ChangedPerson);

/**
 * One entry under "Changes" on the page "Data holders" (FDPG-57, TMF rows E-4 and P): who, when, what. The names
 * are kept as they were, so the entry still reads right once a data holder or an account is gone.
 */
@Schema({ _id: false })
export class DataSourceChange {
  @Prop({ type: Date, required: true })
  at: Date;

  @Prop({ type: String, enum: Object.values(DataSourceChangeAction), required: true })
  action: DataSourceChangeAction;

  /** The Keycloak id of the account that made the change. */
  @Prop({ type: String })
  byUserId?: string;

  @Prop({ type: String })
  byName?: string;

  /** The role the account worked in: Admin or DataSourceAdmin. */
  @Prop({ type: String })
  byRole?: string;

  @Prop({ type: String })
  dataHolderId?: string;

  @Prop({ type: LocalizedTextSchema })
  dataHolderName?: LocalizedText;

  /** People mapped to the data holder by this change. */
  @Prop({ type: [ChangedPersonSchema], default: undefined })
  peopleAdded?: ChangedPerson[];

  /** People no longer mapped to the data holder after this change. */
  @Prop({ type: [ChangedPersonSchema], default: undefined })
  peopleRemoved?: ChangedPerson[];
}

export const DataSourceChangeSchema = SchemaFactory.createForClass(DataSourceChange);

/** Admin's choice on a data source whose Hub record was withdrawn (FDPG-26). */
@Schema({ _id: false })
export class WithdrawnDecision {
  @Prop({ type: String, enum: Object.values(WithdrawnChoice), required: true })
  choice: WithdrawnChoice;

  @Prop({ type: Date, required: true })
  at: Date;

  @Prop({ type: String })
  byUserId?: string;

  @Prop({ type: String })
  byName?: string;
}

export const WithdrawnDecisionSchema = SchemaFactory.createForClass(WithdrawnDecision);
