import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { WaveFileStatus } from '../enum/data-dictionary.enum';

/** A category of a variable, as the file gives it. */
export class ResearcherCategoryDto {
  @ApiProperty({ description: 'The code, as given (RKI gives codes as text)', example: '1' })
  value: unknown;

  @ApiPropertyOptional({ example: 'männlich' })
  label?: string;
}

/**
 * A variable as researchers see it on page 3 (FDPG-32). Texts are the file's, German only, never translated (TMF/RKI,
 * 10 December 2026, question 14); codes, categories and missing values exactly as the file gives them.
 */
export class ResearcherVariableDto {
  @ApiProperty({ example: 'age' })
  name: string;

  @ApiPropertyOptional({ description: '`title` if the file has one, else `description`', example: 'Alter in Jahren' })
  text?: string;

  @ApiPropertyOptional({ description: 'The description, when the file also has a title' })
  description?: string;

  @ApiPropertyOptional({ example: 'integer' })
  type?: string;

  @ApiPropertyOptional({ type: ResearcherCategoryDto, isArray: true })
  categories?: ResearcherCategoryDto[];

  @ApiPropertyOptional({ description: 'false: nominal; true: ordinal' })
  categoriesOrdered?: boolean;

  @ApiPropertyOptional()
  minimum?: unknown;

  @ApiPropertyOptional()
  maximum?: unknown;

  @ApiPropertyOptional({ type: [Object], description: 'Plain values or `{ value, label }` pairs, as given' })
  missingValues?: unknown[];

  @ApiPropertyOptional({ description: 'The chapter, the first level of the list', example: 'Alter und Geschlecht' })
  level1?: string;

  @ApiPropertyOptional({ description: 'The second and last level of the list' })
  level2?: string;

  @ApiPropertyOptional({ example: 'GAD-7' })
  instrument?: string;

  @ApiPropertyOptional({ type: [String], example: ['A', 'B', 'C', 'D', 'SD'] })
  questionnaires?: string[];
}

/** A released wave file as researchers see it, without its variables. */
export class ResearcherWaveFileDto {
  @ApiProperty()
  _id: string;

  @ApiProperty({ type: String, nullable: true, example: '2024', description: 'null for a data source without waves' })
  wave: string | null;

  @ApiProperty({ example: '1.0' })
  version: string;

  @ApiPropertyOptional()
  packageTitle?: string;

  @ApiPropertyOptional()
  packageDescription?: string;

  @ApiProperty({
    enum: [WaveFileStatus.Released, WaveFileStatus.Retired],
    description: 'RETIRED: a later release of the wave replaced it; applications that chose it keep it',
  })
  status: WaveFileStatus.Released | WaveFileStatus.Retired;

  @ApiProperty()
  variableCount: number;

  @ApiProperty({ type: [String], description: 'Every questionnaire any variable lists, sorted', example: ['A', 'SD'] })
  questionnaires: string[];
}

/** One released (or retired) wave file with its variables. */
export class ResearcherWaveFileDetailDto extends ResearcherWaveFileDto {
  @ApiProperty({ type: ResearcherVariableDto, isArray: true })
  variables: ResearcherVariableDto[];
}

/** The data dictionary of a Method B data source as researchers see it (FDPG-32). */
export class ResearcherDictionaryDto {
  @ApiProperty({ example: 'RKI_PANEL' })
  key: string;

  @ApiPropertyOptional({
    example: 'SD',
    description:
      'The questionnaire every participant answered (FDPG-31, set by Admin). The questionnaire warning leaves out ' +
      'the variables that list it',
  })
  questionnaireAnsweredByAll?: string;

  @ApiProperty({
    type: ResearcherWaveFileDto,
    isArray: true,
    description: 'The current release of each wave, newest wave first; one entry for a data source without waves',
  })
  waves: ResearcherWaveFileDto[];
}
