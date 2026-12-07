import { ApiProperty } from '@nestjs/swagger';
import { Expose, Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsMongoId,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { IsNotEmptyString } from 'src/shared/validators/is-not-empty-string.validator';
import { PROJECT_COMPONENT_NAME_MAX_LENGTH, PROJECT_COMPONENTS_MAX_COUNT } from '../utils/project-components.util';

export class ProjectComponentUpdateDto {
  @ApiProperty({ required: false, description: 'Id of an existing entry. Leave out for a new entry.' })
  @Expose()
  @IsOptional()
  @IsMongoId()
  _id?: string;

  @ApiProperty({ maxLength: PROJECT_COMPONENT_NAME_MAX_LENGTH })
  @Expose()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmptyString()
  @MaxLength(PROJECT_COMPONENT_NAME_MAX_LENGTH)
  name: string;

  @ApiProperty({ required: false, default: false })
  @Expose()
  @IsOptional()
  @IsBoolean()
  crossedOut?: boolean;
}

export class SetProjectComponentsDto {
  @ApiProperty({
    type: [ProjectComponentUpdateDto],
    minItems: 1,
    maxItems: PROJECT_COMPONENTS_MAX_COUNT,
    description: 'The complete new list in the order to show',
  })
  @Expose()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PROJECT_COMPONENTS_MAX_COUNT)
  @ValidateNested({ each: true })
  @Type(() => ProjectComponentUpdateDto)
  projectComponents: ProjectComponentUpdateDto[];
}
