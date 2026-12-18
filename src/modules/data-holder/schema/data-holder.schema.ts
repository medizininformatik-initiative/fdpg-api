import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { LocalizedText, LocalizedTextSchema } from 'src/shared/schema/localized-text.schema';

export type DataHolderDocument = DataHolder & Document;

/** How a data holder came into Admin's list (F1). */
export enum DataHolderSource {
  Manual = 'MANUAL',
  HubContributor = 'HUB_CONTRIBUTOR',
  Import = 'IMPORT',
}

/**
 * One entry of Admin's shared list of data holders (`PHASE1-RULES.md` decision 4). A data holder has no
 * key and nothing in Keycloak. MII's locations stay on today's "Locations" page and are not data holders.
 */
@Schema({ collection: 'data-holders', timestamps: true, versionKey: false })
export class DataHolder {
  _id?: string;

  @Prop({ type: LocalizedTextSchema, required: true })
  name: LocalizedText;

  @Prop({ type: String })
  note?: string;

  @Prop({ type: String, enum: Object.values(DataHolderSource), required: true, default: DataHolderSource.Manual })
  source: DataHolderSource;

  /** For a data holder taken over from a Hub contributor: the Hub record it came from. */
  @Prop({ type: String })
  hubExternalIdentifier?: string;

  /** For a data holder imported from a spreadsheet: the name of the file (FDPG-26). */
  @Prop({ type: String })
  importFileName?: string;

  /**
   * For an imported data holder: whether the malware scan checked the file. False while scanning is off
   * (`PHASE1-RULES.md` decision 11).
   */
  @Prop({ type: Boolean })
  importScanned?: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export const DataHolderSchema = SchemaFactory.createForClass(DataHolder);
