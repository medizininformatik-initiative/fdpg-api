import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * The variables a researcher chose from one wave file of a Method B data source (FDPG-32): the wave, the file version
 * and the variable names. Each wave is a cross-section of its own (TMF/RKI, 10 December 2026, question 5). The
 * application keeps the file it was chosen from: a later release of the wave does not change it. The server fills
 * `wave` and `version` from the file and checks the names against it (`ResearcherDictionaryService.checkSelections`).
 */
@Schema({ _id: false })
export class WaveSelection {
  /** The released wave file the variables come from (`wave-files`). */
  @Prop({ type: String, required: true })
  fileId: string;

  /** The file's wave id; `null` for a data source without waves. */
  @Prop({ type: String, default: null })
  wave: string | null;

  /** The file's version. */
  @Prop({ type: String, required: true })
  version: string;

  /** The chosen variable names, in the order chosen. */
  @Prop({ type: [String], default: [] })
  variables: string[];
}

export const WaveSelectionSchema = SchemaFactory.createForClass(WaveSelection);
