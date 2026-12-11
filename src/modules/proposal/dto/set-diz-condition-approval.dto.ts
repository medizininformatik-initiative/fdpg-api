import { Exclude, Expose, Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsMongoId,
  IsNumber,
  IsOptional,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { IsNotEmptyString } from 'src/shared/validators/is-not-empty-string.validator';
import { PROJECT_COMPONENTS_MAX_COUNT } from '../utils/project-components.util';
import { ProjectComponentDataAmountDto } from './project-component-data-amount.dto';

// For some reason the values are all strings so they need to be transformed to the desired type
@Exclude()
export class SetDizConditionApprovalDto {
  @Expose()
  @IsBoolean()
  @Transform((params) => (params.value === 'true' || params.value === true ? true : false))
  value: boolean;

  @Expose()
  @ValidateIf((obj: SetDizConditionApprovalDto) => obj.value === true)
  @IsNumber()
  @Transform((params) => {
    if (params.obj.value === 'false' || params.obj.value === false) {
      return undefined;
    }
    const parsed = parseFloat(params.value);
    return isNaN(parsed) ? undefined : parsed;
  })
  dataAmount?: number;

  @Expose()
  @ValidateIf(
    (obj: SetDizConditionApprovalDto) =>
      obj.value === true && typeof obj.conditionReasoning === 'string' && obj.conditionReasoning.trim() !== '',
  )
  @MaxLength(10_000)
  conditionReasoning?: string;

  @Expose()
  @ValidateIf((obj: SetDizConditionApprovalDto) => obj.value === false)
  @IsNotEmptyString()
  @MaxLength(10_000)
  declineReason?: string;

  @Expose()
  @ValidateIf((obj: SetDizConditionApprovalDto) => obj.value === true)
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROJECT_COMPONENTS_MAX_COUNT)
  @IsMongoId({ each: true })
  projectComponentIds?: string[];

  // Ticked project components with their patient numbers. Required for a positive answer on a project with
  // components (checked in the service); projectComponentIds is then derived from it.
  @Expose()
  @ValidateIf((obj: SetDizConditionApprovalDto) => obj.value === true)
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROJECT_COMPONENTS_MAX_COUNT)
  @ValidateNested({ each: true })
  @Type(() => ProjectComponentDataAmountDto)
  projectComponentDataAmounts?: ProjectComponentDataAmountDto[];
}
