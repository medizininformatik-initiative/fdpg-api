import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({ _id: true })
export class ProjectComponent {
  _id: string;

  @Prop({ type: String, required: true })
  name: string;

  @Prop({ type: Boolean, default: false })
  crossedOut: boolean;
}

const ProjectComponentSchema = SchemaFactory.createForClass(ProjectComponent);

export { ProjectComponentSchema };
