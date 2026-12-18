import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';

export type ConfigTemplateDocument = ConfigTemplate & Document;

/**
 * One uploaded template file of a Method A data source. Researchers download the released one, mark it and
 * upload it again.
 *
 * The release state is read from `config-releases` (kind `TEMPLATE`, `targetId` = this id), which the minimal
 * release writes; `version` is the number Admin's release gave and is never written again.
 */
@Schema({ collection: 'config-templates', timestamps: true, versionKey: false })
export class ConfigTemplate {
  _id?: string;

  @Prop({ type: String, required: true, index: true })
  dataSourceKey: string;

  @Prop({ type: String, required: true })
  fileName: string;

  @Prop({ type: Number, required: true })
  fileSize: number;

  @Prop({ type: String, required: true })
  mimetype: SupportedMimetype;

  /** Where the bytes are in object storage. It carries the document's id, never the data source's key. */
  @Prop({ type: String, required: true })
  blobName: string;

  /** True when the header row carries FDPG's three template columns; false for the data source's own layout. */
  @Prop({ type: Boolean, required: true })
  fdpgFormat: boolean;

  /** The header row as it was read, for Admin's review. Empty when no header could be read. */
  @Prop({ type: [String], default: [] })
  columns: string[];

  /** The number Admin's release gave. Templates count 1, 2, 3 per data source. */
  @Prop({ type: Number })
  version?: number;

  @Prop({ type: String, required: true })
  uploadedBy: string;

  @Prop({ type: Date, required: true })
  uploadedAt: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ConfigTemplateSchema = SchemaFactory.createForClass(ConfigTemplate);

// Two releases must never hand out the same number for one data source; the read that picks it is not a guard.
ConfigTemplateSchema.index(
  { dataSourceKey: 1, version: 1 },
  { unique: true, partialFilterExpression: { version: { $type: 'number' } } },
);
ConfigTemplateSchema.index({ dataSourceKey: 1, uploadedAt: -1 });
