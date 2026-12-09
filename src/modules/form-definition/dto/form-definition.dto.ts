import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import {
  BasicFieldRequired,
  BasicFieldSwitch,
  FormDefinitionState,
  FormElementType,
  WizardPage,
} from '../enum/form-definition.enum';

export class FormElementOptionDto {
  @Expose()
  @IsOptional()
  @IsUUID()
  @ApiPropertyOptional({ description: 'Leave empty for a new option; the API generates it' })
  optionId?: string;

  @Expose()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiProperty({ type: LocalizedTextDto })
  label: LocalizedTextDto;
}

export class FormElementDto {
  @Expose()
  @IsOptional()
  @IsUUID()
  @ApiPropertyOptional({ description: 'Field identity. Leave empty for a new element; the API generates it.' })
  fieldId?: string;

  @Expose()
  @IsInt()
  @Min(WizardPage.Variables)
  @Max(WizardPage.ResearchProject)
  @ApiProperty({ minimum: 3, maximum: 8 })
  page: number;

  @Expose()
  @IsInt()
  @Min(0)
  @ApiProperty()
  order: number;

  @Expose()
  @IsEnum(FormElementType)
  @ApiProperty({ enum: FormElementType })
  type: FormElementType;

  @Expose()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiProperty({ type: LocalizedTextDto })
  label: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({ type: LocalizedTextDto })
  help?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({ type: LocalizedTextDto })
  example?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional({ default: false })
  required?: boolean;

  @Expose()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => FormElementOptionDto)
  @ApiPropertyOptional({ type: FormElementOptionDto, isArray: true })
  options?: FormElementOptionDto[];

  @Expose()
  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional({ default: false })
  retired?: boolean;
}

export class BasicFieldSettingDto {
  @Expose()
  @IsString()
  @ApiProperty({ example: 'keywords' })
  key: string;

  @Expose()
  @IsBoolean()
  @ApiProperty()
  enabled: boolean;

  @Expose()
  @IsBoolean()
  @ApiProperty()
  required: boolean;
}

export class VariablesSettingsDto {
  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({ type: LocalizedTextDto })
  methodCDescription?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({ type: LocalizedTextDto })
  freeTextLabel?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional({ default: false })
  freeTextRequired?: boolean;
}

/** Body of `PUT /form-definitions/:key/draft`. Replaces the draft's content. */
export class FormDraftSaveDto {
  @Expose()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BasicFieldSettingDto)
  @ApiProperty({ type: BasicFieldSettingDto, isArray: true })
  basicFields: BasicFieldSettingDto[];

  @Expose()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => FormElementDto)
  @ApiProperty({ type: FormElementDto, isArray: true })
  elements: FormElementDto[];

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => VariablesSettingsDto)
  @ApiPropertyOptional({ type: VariablesSettingsDto })
  variables?: VariablesSettingsDto;
}

export class FormDefinitionGetDto {
  @ApiProperty()
  _id: string;

  @ApiProperty({ example: 'GEMTEX' })
  dataSourceKey: string;

  @ApiProperty({ enum: FormDefinitionState })
  state: FormDefinitionState;

  @ApiPropertyOptional()
  version?: number;

  @ApiPropertyOptional()
  basedOnVersion?: number;

  @ApiProperty({ type: BasicFieldSettingDto, isArray: true })
  basicFields: BasicFieldSettingDto[];

  @ApiProperty({ type: FormElementDto, isArray: true, description: 'fieldId is always set' })
  elements: FormElementDto[];

  @ApiProperty({ type: VariablesSettingsDto })
  variables: VariablesSettingsDto;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  changeNote?: LocalizedTextDto;

  @ApiPropertyOptional()
  updatedAt?: Date;
}

export class BasicFieldDto {
  @ApiProperty({ example: 'keywords' })
  key: string;

  @ApiProperty({ example: '1.2', description: 'Item of client document D2' })
  d2: string;

  @ApiProperty({ enum: WizardPage })
  page: WizardPage;

  @ApiProperty({ enum: BasicFieldSwitch })
  switch: BasicFieldSwitch;

  @ApiProperty({ enum: BasicFieldRequired })
  required: BasicFieldRequired;

  @ApiPropertyOptional()
  parent?: string;
}

export class FormProblemDto {
  @ApiProperty({ example: 'CHOICE_WITHOUT_OPTIONS', description: 'Web app text key: formEditor.problem.<code>' })
  code: string;

  @ApiPropertyOptional()
  fieldId?: string;

  @ApiPropertyOptional()
  page?: number;

  @ApiPropertyOptional({ type: Object })
  params?: Record<string, string | number>;
}

/** Answer of "Check for problems": errors block a release request, warnings do not. */
export class FormValidationResultDto {
  @ApiProperty({ type: FormProblemDto, isArray: true })
  errors: FormProblemDto[];

  @ApiProperty({ type: FormProblemDto, isArray: true })
  warnings: FormProblemDto[];
}
