import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { DataHolderSource } from '../schema/data-holder.schema';

export class DataHolderCreateDto {
  @Expose()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiProperty({ type: LocalizedTextDto })
  name: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  @ApiPropertyOptional()
  note?: string;

  @Expose()
  @IsOptional()
  @IsEnum(DataHolderSource)
  @ApiPropertyOptional({
    enum: [DataHolderSource.Manual, DataHolderSource.HubContributor],
    default: DataHolderSource.Manual,
    description: 'IMPORT is refused here: imported data holders come only from POST /data-holders/import',
  })
  source?: DataHolderSource;

  @Expose()
  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: '10.48793/NFDI4HEALTH-AP6W2W' })
  hubExternalIdentifier?: string;
}

/** What uses a data holder (column "Used by", F1). A data holder in use cannot be removed. */
export class DataHolderUsageDto {
  @ApiProperty({ type: [String], description: 'Keys of the data sources that name it' })
  dataSourceKeys: string[];

  @ApiProperty({
    type: [String],
    description: 'External identifiers of approved Hub records that chose it and have no data source yet',
  })
  hubRecords: string[];
}

export class DataHolderGetDto {
  @ApiProperty()
  _id: string;

  @ApiProperty({ type: LocalizedTextDto })
  name: LocalizedTextDto;

  @ApiPropertyOptional()
  note?: string;

  @ApiProperty({ enum: DataHolderSource })
  source: DataHolderSource;

  @ApiPropertyOptional()
  hubExternalIdentifier?: string;

  @ApiPropertyOptional({ description: 'For an imported data holder: the name of the file' })
  importFileName?: string;

  @ApiPropertyOptional({ description: 'For an imported data holder: false when the file was not scanned' })
  importScanned?: boolean;

  @ApiPropertyOptional()
  createdAt?: Date;

  @ApiProperty({ type: DataHolderUsageDto })
  usedBy: DataHolderUsageDto;
}

/** What one row of an imported file becomes (FDPG-26). */
export enum DataHolderImportResult {
  New = 'NEW',
  /** A data holder of this name is already in the list: skipped. */
  InList = 'IN_LIST',
  /** An earlier row of the same file has this name: skipped. */
  RepeatedInFile = 'REPEATED_IN_FILE',
}

export class DataHolderImportRowDto {
  @ApiProperty({ description: 'Row number in the file; the header is row 1' })
  line: number;

  @ApiProperty({ type: LocalizedTextDto })
  name: LocalizedTextDto;

  @ApiPropertyOptional()
  note?: string;

  @ApiProperty({ enum: DataHolderImportResult })
  result: DataHolderImportResult;
}

/** The answer of `POST /data-holders/import`: the preview, or what was imported. */
export class DataHolderImportDto {
  @ApiProperty()
  fileName: string;

  @ApiProperty({ description: 'True for the preview: nothing was stored' })
  preview: boolean;

  @ApiProperty({ type: DataHolderImportRowDto, isArray: true })
  rows: DataHolderImportRowDto[];

  @ApiProperty({ description: 'Data holders added (preview: that would be added)' })
  added: number;

  @ApiProperty({ description: 'Rows skipped because the name is already in the list or repeated in the file' })
  skipped: number;

  @ApiProperty({ description: 'True when the file holds more rows than were read' })
  truncated: boolean;

  @ApiProperty({ description: 'False when the malware scan did not check the file (scanning off)' })
  scanned: boolean;
}
