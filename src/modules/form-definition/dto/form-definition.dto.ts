import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { FinalCheckStatementDto, GuideBlockDto } from 'src/modules/guide/dto/guide.dto';
import { EXAMPLE_MAX_LENGTH } from '../constants/element-limits.constants';
import {
  BasicFieldRequired,
  BasicFieldSwitch,
  ElementWidth,
  FormDefinitionState,
  FormElementType,
  ShortTextFormat,
  TextEmphasis,
  WizardPage,
} from '../enum/form-definition.enum';

/** The example text of a text question: the save refuses what "Check for problems" would refuse (S11). */
export class ExampleTextDto {
  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(EXAMPLE_MAX_LENGTH)
  @ApiPropertyOptional({ maxLength: EXAMPLE_MAX_LENGTH })
  de?: string;

  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(EXAMPLE_MAX_LENGTH)
  @ApiPropertyOptional({ maxLength: EXAMPLE_MAX_LENGTH })
  en?: string;
}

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

  @Expose()
  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional({
    description: '"Other, please specify": choosing it opens a short text. At most one per question.',
  })
  specify?: boolean;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({
    type: LocalizedTextDto,
    description:
      'Info text behind the "?" next to an option of the "Type of use" question (FDPG-7). Empty in both ' +
      'languages: no "?". The API drops it on the options of every other question.',
  })
  help?: LocalizedTextDto;
}

export class FormElementConditionDto {
  @Expose()
  @IsUUID()
  @ApiProperty({ description: 'Field id of the trigger: a single choice, multiple choice or dropdown question' })
  fieldId: string;

  @Expose()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  @ApiProperty({
    type: String,
    isArray: true,
    description: 'Option ids of the trigger; the follow-up shows while any of them is chosen',
  })
  optionIds: string[];
}

export class FormElementDto {
  @Expose()
  @IsOptional()
  @IsUUID()
  @ApiPropertyOptional({ description: 'Field identity. Leave empty for a new element; the API generates it.' })
  fieldId?: string;

  @Expose()
  @IsOptional()
  @IsIn(['typeOfUse'])
  @ApiPropertyOptional({
    enum: ['typeOfUse'],
    description:
      'Marks the "Type of use" question (FDPG-7). The API adds it to every form and fixes its page, type, label and ' +
      '"Required"; the data source sets its options and help text.',
  })
  basicField?: string;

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
  @ApiPropertyOptional({
    type: LocalizedTextDto,
    description: 'Help text behind the "?" of an answerable question (FDPG-24). Empty in both languages: no "?".',
  })
  help?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({
    type: LocalizedTextDto,
    description:
      'INFO (FDPG-12): the information text, plain text with line breaks. FORMATTED_TEXT (FDPG-10): formatted text, ' +
      "cleaned on save with the guide's rules",
  })
  text?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => ExampleTextDto)
  @ApiPropertyOptional({ type: ExampleTextDto, description: 'Text questions only; up to 5,000 characters' })
  example?: ExampleTextDto;

  @Expose()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10000)
  @ApiPropertyOptional({
    description:
      'Answer limit of a text question: short text 1 to 500 (default 500), long text 5,000 to 10,000 (default 10,000)',
  })
  maxLength?: number;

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
  @ValidateNested()
  @Type(() => FormElementConditionDto)
  @ApiPropertyOptional({
    type: FormElementConditionDto,
    description: 'Follow-up question (FDPG-11): shown only while the trigger has one of the options. One level deep.',
  })
  condition?: FormElementConditionDto;

  @Expose()
  @IsOptional()
  @IsUUID()
  @ApiPropertyOptional({
    description: 'Field id of the group (FDPG-10) the element sits in, on the same page. The API drops it on a group.',
  })
  groupId?: string;

  @Expose()
  @IsOptional()
  @IsEnum(ShortTextFormat)
  @ApiPropertyOptional({
    enum: ShortTextFormat,
    description: 'Short text only (FDPG-10): the format checked at hand-in. Empty: any text.',
  })
  format?: ShortTextFormat;

  @Expose()
  @IsOptional()
  @IsEnum(ElementWidth)
  @ApiPropertyOptional({
    enum: ElementWidth,
    description:
      'Width of the answer box (FDPG-10 basic styles): short text, date, date range, dropdown, list with suggestions',
  })
  width?: ElementWidth;

  @Expose()
  @IsOptional()
  @IsEnum(TextEmphasis)
  @ApiPropertyOptional({
    enum: TextEmphasis,
    description: 'How an information or formatted text stands out (FDPG-10 basic styles). Empty: a note box.',
  })
  emphasis?: TextEmphasis;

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

  /** Method A and B: the optional info text behind the field's "?" (FDPG-61). */
  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({ type: LocalizedTextDto })
  freeTextInfo?: LocalizedTextDto;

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
  @ValidateNested({ each: true })
  @Type(() => FormElementDto)
  @ApiProperty({
    type: FormElementDto,
    isArray: true,
    description: 'Any number of elements (FA-4); the editor only warns above 15 fields on one page',
  })
  elements: FormElementDto[];

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => VariablesSettingsDto)
  @ApiPropertyOptional({
    type: VariablesSettingsDto,
    deprecated: true,
    description:
      'Ignored. Only PUT /data-source-configs/:key/free-text-settings writes the page-3 settings. Still accepted so that an ' +
      'editor tab opened before this change is not refused.',
  })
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

  @ApiProperty({
    type: GuideBlockDto,
    isArray: true,
    description: "The data source's notes on the guide page (page 2), FDPG-6. Empty when it has none.",
  })
  notes: GuideBlockDto[];

  @ApiProperty({
    type: FinalCheckStatementDto,
    isArray: true,
    description: "The data source's statements on the final check (page 9), FDPG-6. Empty when it has none.",
  })
  statements: FinalCheckStatementDto[];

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

  @ApiPropertyOptional({
    enum: WizardPage,
    description: 'Where researchers fill the field in, when that is not the page it is set on (Project abbreviation)',
  })
  researcherPage?: WizardPage;
}

export class FormProblemDto {
  @ApiProperty({ example: 'CHOICE_TOO_FEW_OPTIONS', description: 'Web app text key: admin.formProblem_<code>' })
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
