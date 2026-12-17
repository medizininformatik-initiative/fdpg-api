import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { LocalizedText, LocalizedTextSchema } from 'src/shared/schema/localized-text.schema';
import { ConfigReleaseKind, ConfigReleaseStatus } from '../enum/config-release.enum';

export type ConfigReleaseDocument = ConfigRelease & Document;

/**
 * A DataSourceAdmin's request to release a form version, a template or a wave file, and Admin's answer
 * (minimal release, brief `delivery-a/tickets/FDPG-18-21-minimal-release.md`).
 */
@Schema({ collection: 'config-releases', timestamps: true, versionKey: false })
export class ConfigRelease {
  _id?: string;

  @Prop({ type: String, required: true, index: true })
  dataSourceKey: string;

  @Prop({ type: String, enum: Object.values(ConfigReleaseKind), required: true })
  kind: ConfigReleaseKind;

  /** The form-definition document, the template version or the wave file to release. */
  @Prop({ type: String, required: true })
  targetId: string;

  /** Wave files only. */
  @Prop({ type: String })
  wave?: string;

  @Prop({
    type: String,
    enum: Object.values(ConfigReleaseStatus),
    required: true,
    default: ConfigReleaseStatus.Pending,
  })
  status: ConfigReleaseStatus;

  @Prop({ type: LocalizedTextSchema })
  changeNote?: LocalizedText;

  @Prop({ type: String, required: true })
  requestedBy: string;

  /** The requester's name when the request was made. Absent on requests made before it was stored. */
  @Prop({ type: String })
  requestedByName?: string;

  @Prop({ type: Date, required: true, default: Date.now })
  requestedAt: Date;

  @Prop({ type: String })
  decidedBy?: string;

  /** The deciding Admin's name at the decision. */
  @Prop({ type: String })
  decidedByName?: string;

  @Prop({ type: Date })
  decidedAt?: Date;

  /** Required for "Send back". */
  @Prop({ type: String })
  sendBackReason?: string;

  /** The version number the release gave. */
  @Prop({ type: Number })
  releasedVersion?: number;

  /**
   * The number a release would have given a form version or a template, stored when Admin sends it back, so the
   * request keeps its title ("version 1") after the send-back (Maria's feedback 2, point 2, 17 December 2026).
   */
  @Prop({ type: Number })
  sentBackVersion?: number;

  createdAt?: Date;
  updatedAt?: Date;
}

export const ConfigReleaseSchema = SchemaFactory.createForClass(ConfigRelease);

// One pending request per data source and kind (per wave for wave files).
ConfigReleaseSchema.index(
  { dataSourceKey: 1, kind: 1, wave: 1 },
  { unique: true, partialFilterExpression: { status: ConfigReleaseStatus.Pending } },
);
ConfigReleaseSchema.index({ status: 1, requestedAt: 1 });
