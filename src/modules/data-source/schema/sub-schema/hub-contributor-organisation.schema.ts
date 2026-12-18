import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/** An organisation that contributes to a Health Study Hub record (F1). */
@Schema({ _id: false })
export class HubContributorOrganisation {
  /** The organisation's name as the Hub gives it. */
  @Prop({ type: String, required: true })
  name: string;

  /** Its role in the Hub, for example "Sponsor (primary)" or, for an affiliation, the person's role. */
  @Prop({ type: String })
  role?: string;
}

export const HubContributorOrganisationSchema = SchemaFactory.createForClass(HubContributorOrganisation);
