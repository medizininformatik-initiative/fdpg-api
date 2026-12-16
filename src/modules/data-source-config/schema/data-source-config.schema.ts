import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { LocalizedText, LocalizedTextSchema } from 'src/shared/schema/localized-text.schema';
import { DataSourceConfigStatus, VariableMethod } from '../enum/data-source-config.enum';
import {
  DataSourceChange,
  DataSourceChangeSchema,
  WithdrawnDecision,
  WithdrawnDecisionSchema,
} from './data-source-change.schema';

export type DataSourceConfigDocument = DataSourceConfig & Document;

/**
 * A configured data source (F1). One record per data source, created by Admin from an approved Health
 * Study Hub record or by hand. MII is built into the code and has no record; DIfE is a configured data
 * source with the key `DIFE` (`PHASE1-RULES.md` decisions 1, 2 and 15).
 */
@Schema({ collection: 'data-source-configs', timestamps: true, versionKey: false })
export class DataSourceConfig {
  _id?: string;

  /**
   * Registry key, as in Keycloak's `assignedDataSources`. Admin can change it while the status is "In setup"
   * (`DataSourceConfigService.changeKey`); from the first switch-on it never changes.
   */
  @Prop({ type: String, required: true, unique: true })
  key: string;

  @Prop({ type: String, required: true, maxlength: 20 })
  shortName: string;

  @Prop({ type: LocalizedTextSchema, required: true })
  name: LocalizedText;

  @Prop({ type: LocalizedTextSchema })
  description?: LocalizedText;

  /** The Hub record the data source was created from; empty for one created by hand. */
  @Prop({
    type: String,
    index: { unique: true, partialFilterExpression: { hubExternalIdentifier: { $type: 'string' } } },
  })
  hubExternalIdentifier?: string;

  @Prop({ type: String, enum: Object.values(VariableMethod), required: true, immutable: true })
  variableMethod: VariableMethod;

  /** Set by Admin at creation; cannot be removed. */
  @Prop({ type: String, required: true })
  firstDataHolderId: string;

  @Prop({ type: [String], default: [] })
  dataHolderIds: string[];

  /**
   * The people of each data holder (FDPG-57; TMF rows E-4 and P): Keycloak account ids, by data-holder id. FDPG keeps
   * the mapping; Keycloak keeps only the role and `assignedDataSources`. Configuration only in Phase 1.
   */
  @Prop({ type: Map, of: [String], default: {} })
  holderPeople?: Record<string, string[]>;

  /** Every change of the data holders and their people, and Admin's choice on a withdrawn Hub record. */
  @Prop({ type: [DataSourceChangeSchema], default: [] })
  changes?: DataSourceChange[];

  /** Admin's choice once the Hub record left the Health Study Hub (FDPG-26). */
  @Prop({ type: WithdrawnDecisionSchema })
  withdrawnDecision?: WithdrawnDecision;

  /**
   * Method B only (FDPG-31): the questionnaire of the data dictionary that every participant answered, for example
   * `SD` for the RKI Panel (TMF/RKI, 14 December 2026). Page 3's questionnaire warning leaves out the variables that
   * list it. Absent: the warning leaves out only the variables that list no questionnaire.
   */
  @Prop({ type: String })
  questionnaireAnsweredByAll?: string;

  @Prop({
    type: String,
    enum: Object.values(DataSourceConfigStatus),
    required: true,
    default: DataSourceConfigStatus.InSetup,
  })
  status: DataSourceConfigStatus;

  createdAt?: Date;
  updatedAt?: Date;
}

export const DataSourceConfigSchema = SchemaFactory.createForClass(DataSourceConfig);
