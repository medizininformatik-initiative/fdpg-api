import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { LocalizedText, LocalizedTextSchema } from 'src/shared/schema/localized-text.schema';
import {
  FinalCheckStatement,
  FinalCheckStatementSchema,
  GuideBlock,
  GuideBlockSchema,
} from 'src/modules/guide/schema/guide-version.schema';
import {
  ElementWidth,
  FormDefinitionState,
  FormElementType,
  ShortTextFormat,
  TextEmphasis,
} from '../enum/form-definition.enum';

export type FormDefinitionDocument = FormDefinition & Document;

@Schema({ _id: false })
export class FormElementOption {
  /** Keeps its identity across versions, like `fieldId`. */
  @Prop({ type: String, required: true })
  optionId: string;

  @Prop({ type: LocalizedTextSchema, required: true })
  label: LocalizedText;

  /** "Other, please specify": choosing it opens a short text (FDPG-10). At most one option per question. */
  @Prop({ type: Boolean })
  specify?: boolean;

  /**
   * Info text behind the "?" next to an option of the "Type of use" question (FDPG-7). Drafts and versions stored
   * before it existed have none; then the option shows no "?".
   */
  @Prop({ type: LocalizedTextSchema })
  help?: LocalizedText;
}

export const FormElementOptionSchema = SchemaFactory.createForClass(FormElementOption);

/**
 * Follow-up rule (FDPG-11): the element shows only while the trigger question's answer holds one of these
 * options. One level deep.
 */
@Schema({ _id: false })
export class FormElementCondition {
  /** The trigger: a single choice, multiple choice or dropdown question of the same form. */
  @Prop({ type: String, required: true })
  fieldId: string;

  @Prop({ type: [String], default: [] })
  optionIds: string[];
}

export const FormElementConditionSchema = SchemaFactory.createForClass(FormElementCondition);

/** One of the data source's own questions (FDPG-9, FDPG-10). */
@Schema({ _id: false })
export class FormElement {
  /**
   * Field identity. The API generates it when the element is first saved and copies it unchanged into every
   * later draft and version; it is never reused. Answers point at it.
   */
  @Prop({ type: String, required: true })
  fieldId: string;

  /**
   * Set when the element is a basic field the data source fills with its own options: `typeOfUse`, the
   * "Type of use" question (FDPG-7). Unset for the data source's own questions.
   */
  @Prop({ type: String })
  basicField?: string;

  /** Wizard page 3 to 8. */
  @Prop({ type: Number, required: true })
  page: number;

  @Prop({ type: Number, required: true })
  order: number;

  @Prop({ type: String, enum: Object.values(FormElementType), required: true })
  type: FormElementType;

  @Prop({ type: LocalizedTextSchema, required: true })
  label: LocalizedText;

  @Prop({ type: LocalizedTextSchema })
  help?: LocalizedText;

  /**
   * The text of an information text (FDPG-12): plain text with line breaks, never HTML. Of a formatted text
   * (FDPG-10): formatted text, cleaned on save. Unset for the other types.
   */
  @Prop({ type: LocalizedTextSchema })
  text?: LocalizedText;

  /** Example text of a text question, up to 5,000 characters, shown in a permanent box (FDPG-23). */
  @Prop({ type: LocalizedTextSchema })
  example?: LocalizedText;

  /** Answer limit in characters of a text question (FDPG-10, FDPG-23). Unset for the other types. */
  @Prop({ type: Number })
  maxLength?: number;

  @Prop({ type: Boolean, default: false })
  required: boolean;

  @Prop({ type: [FormElementOptionSchema], default: undefined })
  options?: FormElementOption[];

  /** Set on a follow-up question (FDPG-11). */
  @Prop({ type: FormElementConditionSchema })
  condition?: FormElementCondition;

  /** The field id of the group (FDPG-10) the element sits in, on the same page. Unset on a group itself. */
  @Prop({ type: String })
  groupId?: string;

  /** Short text only (FDPG-10): the format checked at hand-in. Unset: any text. */
  @Prop({ type: String, enum: Object.values(ShortTextFormat) })
  format?: ShortTextFormat;

  /** The width of the answer box (FDPG-10 basic styles). Unset: full width. */
  @Prop({ type: String, enum: Object.values(ElementWidth) })
  width?: ElementWidth;

  /** How an information or formatted text stands out (FDPG-10 basic styles). Unset: a note box. */
  @Prop({ type: String, enum: Object.values(TextEmphasis) })
  emphasis?: TextEmphasis;

  /** Retired elements stay so old answers keep their meaning; new applications do not show them. */
  @Prop({ type: Boolean, default: false })
  retired: boolean;
}

export const FormElementSchema = SchemaFactory.createForClass(FormElement);

/** A basic field switched on or off for this data source (FDPG-7). */
@Schema({ _id: false })
export class BasicFieldSetting {
  /** Key in the basic-field catalogue. */
  @Prop({ type: String, required: true })
  key: string;

  @Prop({ type: Boolean, required: true })
  enabled: boolean;

  @Prop({ type: Boolean, required: true })
  required: boolean;
}

export const BasicFieldSettingSchema = SchemaFactory.createForClass(BasicFieldSetting);

/** Page-3 settings that travel with the form version (FDPG-55/35 slice). */
@Schema({ _id: false })
export class VariablesSettings {
  /** Method C: the description shown above "Requested data". */
  @Prop({ type: LocalizedTextSchema })
  methodCDescription?: LocalizedText;

  /** Method A: the label of "Anything else about the data you need?" when changed. */
  @Prop({ type: LocalizedTextSchema })
  freeTextLabel?: LocalizedText;

  /** Method A and B: the optional info text behind the field's "?" (FDPG-61). */
  @Prop({ type: LocalizedTextSchema })
  freeTextInfo?: LocalizedText;

  /** Method A: whether the free-text field is required. Method C's "Requested data" is always required. */
  @Prop({ type: Boolean, default: false })
  freeTextRequired: boolean;
}

export const VariablesSettingsSchema = SchemaFactory.createForClass(VariablesSettings);

/**
 * A draft or a version of a configured data source's application form (FDPG-7). This is not today's MII
 * form versioning (`proposal-form` module, `proposal-forms` collection), which stays as it is.
 */
@Schema({ collection: 'form-definitions', timestamps: true, versionKey: false })
export class FormDefinition {
  _id?: string;

  @Prop({ type: String, required: true, index: true })
  dataSourceKey: string;

  @Prop({ type: String, enum: Object.values(FormDefinitionState), required: true, default: FormDefinitionState.Draft })
  state: FormDefinitionState;

  /**
   * The data source's key while this document is its editable draft (DRAFT or SENT_BACK), else unset.
   * A unique index on it lets the database refuse a second open draft.
   */
  @Prop({ type: String, index: { unique: true, sparse: true } })
  openDraftOf?: string;

  /** Set on release: 1, 2, 3 per data source. Empty while not released. */
  @Prop({ type: Number })
  version?: number;

  /** The released version a draft was copied from. */
  @Prop({ type: Number })
  basedOnVersion?: number;

  @Prop({ type: [BasicFieldSettingSchema], default: [] })
  basicFields: BasicFieldSetting[];

  @Prop({ type: [FormElementSchema], default: [] })
  elements: FormElement[];

  @Prop({ type: VariablesSettingsSchema, default: () => ({}) })
  variables: VariablesSettings;

  /**
   * The data source's notes on the guide page (page 2), shown in its own tab next to the shared guide (FDPG-6).
   * Kept in the form editor and released with the form version. Unset on drafts and versions stored before.
   */
  @Prop({ type: [GuideBlockSchema], default: undefined })
  notes?: GuideBlock[];

  /**
   * The data source's statements on the final check (page 9), which researchers tick next to the shared ones
   * (FDPG-6). Released with the form version. Unset on drafts and versions stored before.
   */
  @Prop({ type: [FinalCheckStatementSchema], default: undefined })
  statements?: FinalCheckStatement[];

  @Prop({ type: LocalizedTextSchema })
  changeNote?: LocalizedText;

  @Prop({ type: String })
  updatedBy?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export const FormDefinitionSchema = SchemaFactory.createForClass(FormDefinition);

// One released document per data source and version number.
FormDefinitionSchema.index(
  { dataSourceKey: 1, version: 1 },
  { unique: true, partialFilterExpression: { version: { $type: 'number' } } },
);
