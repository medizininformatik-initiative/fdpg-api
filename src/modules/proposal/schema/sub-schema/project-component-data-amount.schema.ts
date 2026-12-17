import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

// The patient number a location gives for one ticked project component (FDPG-48 follow-up).
@Schema({ _id: false })
export class ProjectComponentDataAmount {
  @Prop({ type: String, required: true })
  projectComponentId: string;

  @Prop({ type: Number, required: true })
  dataAmount: number;
}

const ProjectComponentDataAmountSchema = SchemaFactory.createForClass(ProjectComponentDataAmount);

export { ProjectComponentDataAmountSchema };
