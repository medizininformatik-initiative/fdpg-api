import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { HubLocalizedTextDto, LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { IsValidId } from 'src/shared/validators/is-valid-id.validator';
import { DataSourceConfigStatus, VariableMethod } from '../enum/data-source-config.enum';
import { OFFERED_SEARCH_MAX_LENGTH } from '../utils/offered-data-source-search.util';
import { DataSourceConfigKeyDto } from './data-source-config-key.dto';
import { WithdrawnDecisionGetDto } from './data-source-holders.dto';

/** The longest questionnaire name Admin can enter for `questionnaireAnsweredByAll`. */
export const QUESTIONNAIRE_NAME_MAX_LENGTH = 50;

/**
 * A configured data source as the API returns it. For a DataSourceAdmin whose key has no record yet,
 * only `key` is set (the FDPG-57 answer).
 */
export class DataSourceConfigGetDto extends DataSourceConfigKeyDto {
  @ApiPropertyOptional({ example: 'GeMTeX' })
  shortName?: string;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  name?: LocalizedTextDto;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  description?: LocalizedTextDto;

  @ApiPropertyOptional({ example: '10.48793/NFDI4HEALTH-AP6W2W' })
  hubExternalIdentifier?: string;

  @ApiPropertyOptional({ enum: VariableMethod })
  variableMethod?: VariableMethod;

  @ApiPropertyOptional()
  firstDataHolderId?: string;

  @ApiPropertyOptional({ type: String, isArray: true })
  dataHolderIds?: string[];

  @ApiPropertyOptional({
    example: 'SD',
    description: 'Method B: the questionnaire every participant answered; the questionnaire warning leaves it out',
  })
  questionnaireAnsweredByAll?: string;

  @ApiPropertyOptional({ enum: DataSourceConfigStatus })
  status?: DataSourceConfigStatus;

  @ApiPropertyOptional()
  createdAt?: Date;

  /** Admin only: set when the Hub record the data source was made from left the Health Study Hub (F1). */
  @ApiPropertyOptional()
  hubWithdrawnAt?: Date;

  /** Admin only: the choice Admin made once the Hub record was withdrawn ("Keep visible" or "Hide", FDPG-26). */
  @ApiPropertyOptional({ type: WithdrawnDecisionGetDto })
  withdrawnDecision?: WithdrawnDecisionGetDto;
}

/**
 * Body of `PATCH /data-source-configs/{key}`: Admin edits the names and the description (F1) and, for Method B, the
 * questionnaire every participant answered (FDPG-31).
 */
export class DataSourceConfigUpdateDto {
  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  @ApiPropertyOptional({ example: 'GeMTeX', maxLength: 20 })
  shortName?: string;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => HubLocalizedTextDto)
  @ApiPropertyOptional({ type: HubLocalizedTextDto })
  name?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => HubLocalizedTextDto)
  @ApiPropertyOptional({ type: HubLocalizedTextDto, description: 'Both languages empty removes the description' })
  description?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(QUESTIONNAIRE_NAME_MAX_LENGTH)
  @ApiPropertyOptional({
    example: 'SD',
    maxLength: QUESTIONNAIRE_NAME_MAX_LENGTH,
    description:
      'Method B only: the questionnaire of the data dictionary every participant answered. An empty text removes it',
  })
  questionnaireAnsweredByAll?: string;
}

/** Body of `PATCH /data-source-configs/{key}/key` (F1). */
export class DataSourceConfigKeyChangeDto {
  @Expose()
  @IsString()
  @ApiProperty({ example: 'GEMTEX', description: 'The new key: 2 to 12 capital letters, digits or "_"' })
  key: string;
}

/** Body of `PATCH /data-source-configs/{key}/active` (F1). */
export class DataSourceConfigActiveDto {
  @Expose()
  @IsBoolean()
  @ApiProperty()
  active: boolean;
}

/** A Keycloak account that holds a data source's key in `assignedDataSources` (warning before a key change). */
export class DataSourceKeyAccountDto {
  @ApiProperty()
  username: string;

  @ApiPropertyOptional()
  firstName?: string;

  @ApiPropertyOptional()
  lastName?: string;

  @ApiPropertyOptional()
  email?: string;

  @ApiProperty({ type: [String], example: ['DataSourceAdmin'] })
  roles: string[];
}

export class DataSourceConfigCreateDto {
  @Expose()
  @IsString()
  @ApiProperty({ example: 'GEMTEX', description: '2 to 12 capital letters, digits or "_", starting with a letter' })
  key: string;

  @Expose()
  @IsString()
  @MaxLength(20)
  @ApiProperty({ example: 'GeMTeX', maxLength: 20 })
  shortName: string;

  @Expose()
  @ValidateNested()
  @Type(() => HubLocalizedTextDto)
  @ApiProperty({ type: HubLocalizedTextDto })
  name: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => HubLocalizedTextDto)
  @ApiPropertyOptional({ type: HubLocalizedTextDto })
  description?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ description: 'Empty for a data source created by hand' })
  hubExternalIdentifier?: string;

  @Expose()
  @IsEnum(VariableMethod)
  @ApiProperty({ enum: VariableMethod })
  variableMethod: VariableMethod;

  @Expose()
  @IsValidId()
  @ApiProperty({ description: 'Id of a data holder in the shared list' })
  firstDataHolderId: string;
}

/** A data holder as page 1 shows it. */
export class OfferedDataHolderDto {
  @ApiProperty()
  _id: string;

  @ApiProperty({ type: LocalizedTextDto })
  name: LocalizedTextDto;
}

/** A text of a Health Study Hub record in one language. */
export class HubRecordTextDto {
  @ApiProperty({ example: 'en' })
  language: string;

  @ApiProperty()
  value: string;
}

/** What page 1 shows of the Health Study Hub record under "More info"; absent once the record is withdrawn. */
export class OfferedHubRecordDto {
  @ApiProperty({ example: 'nfdi4health-9' })
  externalIdentifier: string;

  @ApiProperty({ type: HubRecordTextDto, isArray: true })
  titles: HubRecordTextDto[];

  @ApiProperty({ type: HubRecordTextDto, isArray: true })
  descriptions: HubRecordTextDto[];

  @ApiProperty({ type: [String] })
  keywords: string[];
}

/**
 * A configured data source as researchers see it on page 1 (FDPG-26). Only data sources that are visible to
 * researchers are listed: "Active" on and everything they need released.
 */
export class OfferedDataSourceDto {
  @ApiProperty({ example: 'GEMTEX' })
  key: string;

  @ApiProperty({ example: 'GeMTeX' })
  shortName: string;

  @ApiProperty({ type: LocalizedTextDto })
  name: LocalizedTextDto;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  description?: LocalizedTextDto;

  @ApiProperty({ enum: VariableMethod })
  variableMethod: VariableMethod;

  @ApiProperty({ description: 'The released form version a new application starts with' })
  formVersion: number;

  @ApiProperty({ enum: DataSourceConfigStatus })
  status: DataSourceConfigStatus;

  @ApiProperty({ type: OfferedDataHolderDto, isArray: true, description: 'The first data holder comes first' })
  dataHolders: OfferedDataHolderDto[];

  @ApiPropertyOptional({ type: OfferedHubRecordDto })
  hubRecord?: OfferedHubRecordDto;
}

/** The search on page 1 (FDPG-27). Both filters are optional; the page applies the data-holder filter itself. */
export class OfferedDataSourceQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(OFFERED_SEARCH_MAX_LENGTH)
  @ApiPropertyOptional({
    example: 'nutrition cohort',
    maxLength: OFFERED_SEARCH_MAX_LENGTH,
    description:
      "Plain text, case ignored, ß as ss. Every word must occur in the short name, the name, the Hub record's " +
      "titles or, without titlesOnly, the description, the Hub record's descriptions, its keywords or the data " +
      "holders' names.",
  })
  search?: string;

  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
  @IsBoolean()
  @ApiPropertyOptional({ type: Boolean, description: 'Search the titles only' })
  titlesOnly?: boolean;
}
