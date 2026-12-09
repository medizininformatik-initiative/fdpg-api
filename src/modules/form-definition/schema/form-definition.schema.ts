import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { LocalizedText, LocalizedTextSchema } from 'src/shared/schema/localized-text.schema';
import { FormDefinitionState, FormElementType } from '../enum/form-definition.enum';

export type FormDefinitionDocument = FormDefinition & Document;

@Schema({ _id: false })
export class FormElementOption {
  /** Keeps its identity across versions, like `fieldId`. */
  @Prop({ type: String, required: true })
  optionId: string;

  @Prop({ type: LocalizedTextSchema, required: true })
  label: LocalizedText;
}

export const FormElementOptionSchema = SchemaFactory.createForClass(FormElementOption);

/** One of the data source's own questions (FDPG-9, FDPG-10). */
@Schema({ _id: false })
export class FormElement {
  /**
   * Field identity. The API generates it when the element is first saved and copies it unchanged into every
   * later draft and version; it is never reused. Answers point at it.
   */
  @Prop({ type: String, required: true })
  fieldId: string;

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

  /** Example text of a long-text question (FDPG-23). */
  @Prop({ type: LocalizedTextSchema })
  example?: LocalizedText;

  @Prop({ type: Boolean, default: false })
  required: boolean;

  @Prop({ type: [FormElementOptionSchema], default: undefined })
  options?: FormElementOption[];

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
