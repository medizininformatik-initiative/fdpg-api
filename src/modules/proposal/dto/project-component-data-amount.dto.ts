import { ApiProperty } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsInt, IsMongoId, Min } from 'class-validator';

export class ProjectComponentDataAmountDto {
  @ApiProperty({ description: 'Id of a project component of the proposal' })
  @Expose()
  @IsMongoId()
  projectComponentId: string;

  @ApiProperty({ minimum: 1, description: 'Number of patients/cases the location gives for this component' })
  @Expose()
  @IsInt()
  @Min(1)
  dataAmount: number;
}
