import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Schema as MongooseSchema } from 'mongoose';
import { ProblemCode, ProblemLevel } from '../enum/data-dictionary.enum';

/** One problem the check found, with its place in the file. */
@Schema({ _id: false })
export class WaveFileProblem {
  @Prop({ type: String, enum: Object.values(ProblemLevel), required: true })
  level: ProblemLevel;

  @Prop({ type: String, enum: Object.values(ProblemCode), required: true })
  code: ProblemCode;

  /** Where in the file, for example `resources[0].schema.fields[3].constraints.minimum`. */
  @Prop({ type: String })
  path?: string;

  /** The variable's name, when the problem belongs to one. */
  @Prop({ type: String })
  variable?: string;

  /** The values the message names, for example `{ property: 'creator' }`. Texts from the file are quoted as they are. */
  @Prop({ type: MongooseSchema.Types.Mixed })
  params?: Record<string, unknown>;
}
const WaveFileProblemSchema = SchemaFactory.createForClass(WaveFileProblem);

/**
 * One variable of a wave file (F3). Answer codes, categories and missing values are kept exactly as the file gives
 * them: FDPG never decides from a code's number that it is missing (TMF/RKI, 10 December 2026, question 10).
 */
@Schema({ _id: false })
export class DictionaryVariable {
  /** The same name in two waves is the same variable with the same answer codes (TMF/RKI, question 4). */
  @Prop({ type: String, required: true })
  name: string;

  @Prop({ type: String })
  title?: string;

  @Prop({ type: String })
  description?: string;

  /** What researchers read: `title` if the file has one, else `description`. German only, never translated. */
  @Prop({ type: String })
  text?: string;

  /** The Frictionless type as given; absent means `any`. Answer codes come as `string` (TMF/RKI, question 12). */
  @Prop({ type: String })
  type?: string;

  /** The answer options, `{ value, label }`, as given. */
  @Prop({ type: [MongooseSchema.Types.Mixed], default: undefined })
  categories?: { value: unknown; label: string }[];

  /** `false`: nominal; `true`: ordinal. */
  @Prop({ type: Boolean })
  categoriesOrdered?: boolean;

  /** `constraints.enum` as given. */
  @Prop({ type: [MongooseSchema.Types.Mixed], default: undefined })
  allowedCodes?: unknown[];

  /** `constraints.minimum` as given; RKI gives limits at least for the variables used to select participants. */
  @Prop({ type: MongooseSchema.Types.Mixed })
  minimum?: unknown;

  @Prop({ type: MongooseSchema.Types.Mixed })
  maximum?: unknown;

  /** As given: plain values or `{ value, label }` pairs (both Frictionless v2 forms); the schema's list if the field has none. */
  @Prop({ type: [MongooseSchema.Types.Mixed], default: undefined })
  missingValues?: unknown[];

  /** `metadata_fdpg.subjects.level_1`: the chapter, the first level of the tree. */
  @Prop({ type: String })
  level1?: string;

  /** `metadata_fdpg.subjects.level_2`: the second and last level of the tree. */
  @Prop({ type: String })
  level2?: string;

  /** `metadata_fdpg.survey_instrument`, for example "GAD-7". */
  @Prop({ type: String })
  instrument?: string;

  /**
   * `metadata_fdpg.questionnaire`: the questionnaires the variable belongs to, in file order, for example `['A']`;
   * the RKI Panel's core variables list all five, `['A', 'B', 'C', 'D', 'SD']` (TMF/RKI, 14 December 2026). A
   * filter, never a level of the tree (TMF/RKI, question 7).
   */
  @Prop({ type: [String], default: undefined })
  questionnaires?: string[];

  /** `metadata_fdpg.derived_from`: the original variable or variables (TMF/RKI, question 13). */
  @Prop({ type: [String], default: undefined })
  derivedFrom?: string[];

  /** Every other property of the field, kept as received, in its place (for example `{ constraints: { pattern } }`). */
  @Prop({ type: MongooseSchema.Types.Mixed })
  extra?: Record<string, unknown>;
}
const DictionaryVariableSchema = SchemaFactory.createForClass(DictionaryVariable);

/** What changed against the released file of the same wave, by variable name. */
@Schema({ _id: false })
export class WaveFileChanges {
  @Prop({ type: String, required: true })
  againstFileId: string;

  @Prop({ type: String })
  againstVersion?: string;

  @Prop({ type: [String], default: [] })
  added: string[];

  @Prop({ type: [String], default: [] })
  removed: string[];

  @Prop({ type: [String], default: [] })
  changed: string[];
}
const WaveFileChangesSchema = SchemaFactory.createForClass(WaveFileChanges);

/** Counts for the list and the report. */
@Schema({ _id: false })
export class WaveFileSummary {
  @Prop({ type: Number, required: true })
  variables: number;

  /** Distinct `level_1` texts. */
  @Prop({ type: Number, required: true })
  level1: number;

  /** Distinct `level_1` and `level_2` pairs. */
  @Prop({ type: Number, required: true })
  level2: number;

  /** Every questionnaire any variable lists, sorted. */
  @Prop({ type: [String], default: [] })
  questionnaires: string[];

  /** Not `errors`: Mongoose reserves that path on documents for validation results. */
  @Prop({ type: Number, required: true })
  errorCount: number;

  @Prop({ type: Number, required: true })
  warningCount: number;
}
const WaveFileSummarySchema = SchemaFactory.createForClass(WaveFileSummary);

export type WaveFileDocument = WaveFile & Document;

/**
 * One uploaded file of a Method B data dictionary: one Frictionless Data Package per wave (F3, FDPG-30). Its release
 * state is read from `config-releases` (kind `WAVE_FILE`, `targetId` = this id), which the minimal release writes.
 */
@Schema({ collection: 'wave-files', timestamps: true, versionKey: false })
export class WaveFile {
  _id?: string;

  @Prop({ type: String, required: true, index: true })
  dataSourceKey: string;

  /** False when the file was not valid JSON or not a readable Data Package; it then has only the report. */
  @Prop({ type: Boolean, required: true })
  readable: boolean;

  /** The wave id, for example `2024`; `null` for a data source without waves (and for an unreadable file). */
  @Prop({ type: String, default: null })
  wave: string | null;

  /** The package's `version`. With the wave it names the file; an application stores both (FDPG-32). */
  @Prop({ type: String })
  version?: string;

  @Prop({ type: String })
  packageName?: string;

  @Prop({ type: String })
  packageTitle?: string;

  @Prop({ type: String })
  packageDescription?: string;

  @Prop({ type: [DictionaryVariableSchema], default: [] })
  variables: DictionaryVariable[];

  /** The package's and resources' other properties, kept as received: `{ package, resources }`. */
  @Prop({ type: MongooseSchema.Types.Mixed })
  extra?: Record<string, unknown>;

  @Prop({ type: [WaveFileProblemSchema], default: [] })
  problems: WaveFileProblem[];

  @Prop({ type: WaveFileSummarySchema, required: true })
  summary: WaveFileSummary;

  @Prop({ type: WaveFileChangesSchema })
  changes?: WaveFileChanges;

  @Prop({ type: String, required: true })
  fileName: string;

  @Prop({ type: Number, required: true })
  fileSize: number;

  @Prop({ type: String, required: true })
  uploadedBy: string;

  @Prop({ type: Date, required: true })
  uploadedAt: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const WaveFileSchema = SchemaFactory.createForClass(WaveFile);

WaveFileSchema.index({ dataSourceKey: 1, wave: 1, uploadedAt: -1 });
