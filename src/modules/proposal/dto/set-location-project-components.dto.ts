import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, ValidateNested } from 'class-validator';
import { PROJECT_COMPONENTS_MAX_COUNT } from '../utils/project-components.util';
import { ProjectComponentDataAmountDto } from './project-component-data-amount.dto';

export class SetLocationProjectComponentsDto {
  @ApiProperty({
    type: [ProjectComponentDataAmountDto],
    maxItems: PROJECT_COMPONENTS_MAX_COUNT,
    description: "The location's ticked project components, each with its patient number",
  })
  @Expose()
  @IsArray()
  @ArrayMaxSize(PROJECT_COMPONENTS_MAX_COUNT)
  @ValidateNested({ each: true })
  @Type(() => ProjectComponentDataAmountDto)
  projectComponentDataAmounts: ProjectComponentDataAmountDto[];
}
