import {
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Expose, Transform, Type } from 'class-transformer';
import { DataSourceStatus, DataSourceSortField, SortOrder, DataSourceOrigin } from '../enum/data-source-status.enum';
import { Language } from 'src/shared/enums/language.enum';

/**
 * Language-specific text entry
 */
export class DataSourceLanguageDto {
  @Expose()
  @IsEnum(Language)
  language: Language;

  @Expose()
  @IsString()
  value: string;
}

/** An organisation that contributes to a Hub record: help for Admin, not a data holder (F1). */
export class DataSourceContributorOrganisationDto {
  @Expose()
  name: string;

  @Expose()
  role?: string;
}

/** Body of `PATCH /data-sources/{externalIdentifier}/status`: approve a pending record (F1). */
export class DataSourceApproveDto {
  @IsIn([DataSourceStatus.APPROVED])
  @ApiProperty({ enum: [DataSourceStatus.APPROVED] })
  status: DataSourceStatus.APPROVED;

  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  @ApiProperty({ type: [String], description: 'At least one data holder from the list' })
  dataHolderIds: string[];
}

/**
 * Data Transfer Object for DataSource entity
 */
export class DataSourceDto {
  @Expose()
  @Transform(({ value }) => value?.toString())
  @IsString()
  _id: string;

  @Expose()
  @IsString()
  externalIdentifier: string;

  @Expose()
  @IsEnum(DataSourceOrigin)
  origin: DataSourceOrigin;

  @Expose()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DataSourceLanguageDto)
  titles: DataSourceLanguageDto[];

  @Expose()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DataSourceLanguageDto)
  descriptions: DataSourceLanguageDto[];

  @Expose()
  @IsString()
  collection: string;

  @Expose()
  @IsString()
  classification: string;

  @Expose()
  @IsEnum(DataSourceStatus)
  status: DataSourceStatus;

  @Expose()
  active: boolean;

  @Expose()
  @IsOptional()
  approvalDate?: Date;

  @Expose()
  @IsOptional()
  keywords?: string[];

  @Expose()
  @IsOptional()
  @Type(() => DataSourceContributorOrganisationDto)
  contributorOrganisations?: DataSourceContributorOrganisationDto[];

  /** The data holders chosen when the record was approved (F1). */
  @Expose()
  @IsOptional()
  dataHolderIds?: string[];

  /** Set when a complete synchronisation no longer found the record in the Hub (F1). */
  @Expose()
  @IsOptional()
  withdrawnAt?: Date;

  @Expose()
  createdAt: Date;

  @Expose()
  updatedAt: Date;
}

/**
 * Pagination parameters for DataSource queries
 */
export class DataSourcePaginationParamsDto {
  @IsNumber()
  @Min(1)
  page: number;

  @IsNumber()
  @Min(1)
  pageSize: number;
}

/**
 * Search parameters for DataSource queries
 */
export class DataSourceSearchParamsDto {
  @IsOptional()
  @IsString()
  query?: string;

  @IsOptional()
  @IsEnum(DataSourceStatus)
  status?: DataSourceStatus;

  @IsOptional()
  @IsEnum(DataSourceSortField)
  sortBy?: DataSourceSortField;

  @IsOptional()
  @IsEnum(SortOrder)
  sortOrder?: SortOrder;

  @IsOptional()
  @IsEnum(Language)
  language?: Language;
}

/**
 * Paginated search results for DataSource entities
 */
export class DataSourcePaginatedResultDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DataSourceDto)
  data: DataSourceDto[];

  @IsNumber()
  total: number;

  @IsNumber()
  page: number;

  @IsNumber()
  pageSize: number;

  @IsNumber()
  totalPages: number;
}
