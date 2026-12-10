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
  @ApiPropertyOptional({ enum: DataHolderSource, default: DataHolderSource.Manual })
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

  @ApiPropertyOptional()
  createdAt?: Date;

  @ApiProperty({ type: DataHolderUsageDto })
  usedBy: DataHolderUsageDto;
}
