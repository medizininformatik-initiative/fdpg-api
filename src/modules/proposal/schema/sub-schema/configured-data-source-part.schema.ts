import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Schema as MongooseSchema } from 'mongoose';
import { SupportedMimetype } from '../../enums/supported-mime-type.enum';
import { WaveSelection, WaveSelectionSchema } from './wave-selection.schema';

/** One row a researcher marked, as the uploaded file spelled it. */
@Schema({ _id: false })
export class ConfiguredMarkedRow {
  @Prop({ type: String, required: true })
  item: string;

  @Prop({ type: String, default: '' })
  description: string;
}

export const ConfiguredMarkedRowSchema = SchemaFactory.createForClass(ConfiguredMarkedRow);

/**
 * The template a researcher marked and uploaded on page 3 of a Method A data source. Server-owned:
 * it is written by the upload route alone and never taken from a saved application.
 */
@Schema({ _id: false })
export class ConfiguredVariableFile {
  @Prop({ type: String, required: true })
  fileName: string;

  @Prop({ type: Number, required: true })
  fileSize: number;

  @Prop({ type: String, required: true })
  mimetype: SupportedMimetype;

  @Prop({ type: String, required: true })
  blobName: string;

  /** The released template version the file was made from. A later release only warns; it never refuses. */
  @Prop({ type: Number, required: true })
  templateVersion: number;

  @Prop({ type: Date, required: true })
  uploadedAt: Date;

  /**
   * How many rows the file marks. Absent for a file whose template is in the data source's own layout, or
   * whose header row could not be read: nothing was counted there, and no count must be shown.
   */
  @Prop({ type: Number })
  markedCount?: number;

  /** The marked rows themselves, capped while they are read, so one application cannot grow without bound. */
  @Prop({ type: [ConfiguredMarkedRowSchema], default: undefined })
  markedRows?: ConfiguredMarkedRow[];

  /**
   * What the malware scan concluded when the file was stored: false when it was scanned and found clean, true
   * when it was kept without a scan (scanning off, or the scanner down). Absent for a file stored before the
   * flag existed; such a file is never shown as scanned.
   */
  @Prop({ type: Boolean })
  unscanned?: boolean;
}

export const ConfiguredVariableFileSchema = SchemaFactory.createForClass(ConfiguredVariableFile);

/**
 * The part of an application that belongs to one configured data source (FDPG-7). Optional: MII and DIfE
 * applications never have it, and old applications are not back-filled (`PHASE1-RULES.md` decision 15).
 * Basic fields keep today's storage; this part holds only the data source's own answers.
 */
@Schema({ _id: false })
export class ConfiguredDataSourcePart {
  /** Key of the configured data source. */
  @Prop({ type: String, required: true })
  key: string;

  /** The released form version the application started with. */
  @Prop({ type: Number, required: true })
  formVersion: number;

  /** Answers by field id (`FormElement.fieldId`). */
  @Prop({ type: MongooseSchema.Types.Mixed, default: () => ({}) })
  answers: Record<string, unknown>;

  /** Method A: the marked template. Absent until the researcher has uploaded one. */
  @Prop({ type: ConfiguredVariableFileSchema })
  variableFile?: ConfiguredVariableFile;

  /**
   * The free-text answer of page 3. Method C always asks for it; Method A and B ask for it as well, and the
   * form version says whether it has to be answered. Absent while the researcher has written nothing.
   */
  @Prop({ type: String })
  variableText?: string;

  /** Method B only: the variables chosen per wave (FDPG-32). Absent on other data sources and on old applications. */
  @Prop({ type: [WaveSelectionSchema], default: undefined })
  waveSelections?: WaveSelection[];

  /**
   * The data holders the researcher asks, for a data source with more than one (FDPG-26). Absent means "All data
   * holders", the default, as for MII's locations; absent on old applications too, so none needs a migration.
   */
  @Prop({ type: [String], default: undefined })
  dataHolderIds?: string[];

  /**
   * True once the researcher has opened the data source's tab of notes on page 2 (FDPG-6), shown as "Opened".
   * Absent before, and on old applications.
   */
  @Prop({ type: Boolean })
  notesOpened?: boolean;
}

export const ConfiguredDataSourcePartSchema = SchemaFactory.createForClass(ConfiguredDataSourcePart);
