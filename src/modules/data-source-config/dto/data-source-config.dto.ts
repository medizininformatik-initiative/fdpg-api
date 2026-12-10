import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { IsValidId } from 'src/shared/validators/is-valid-id.validator';
import { DataSourceConfigStatus, VariableMethod } from '../enum/data-source-config.enum';
import { DataSourceConfigKeyDto } from './data-source-config-key.dto';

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

  @ApiPropertyOptional({ enum: DataSourceConfigStatus })
  status?: DataSourceConfigStatus;

  @ApiPropertyOptional()
  createdAt?: Date;

  /** Admin only: set when the Hub record the data source was made from left the Health Study Hub (F1). */
  @ApiPropertyOptional()
  hubWithdrawnAt?: Date;
}

/** Body of `PATCH /data-source-configs/{key}`: Admin edits the names and the description (F1). */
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
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({ type: LocalizedTextDto })
  name?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({ type: LocalizedTextDto, description: 'Both languages empty removes the description' })
  description?: LocalizedTextDto;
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
  @Type(() => LocalizedTextDto)
  @ApiProperty({ type: LocalizedTextDto })
  name: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({ type: LocalizedTextDto })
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
