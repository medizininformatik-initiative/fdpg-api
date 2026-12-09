import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { ConfigReleaseKind, ConfigReleaseStatus } from '../enum/config-release.enum';

export class ConfigReleaseQueryDto {
  @Expose()
  @IsOptional()
  @IsEnum(ConfigReleaseStatus)
  @ApiPropertyOptional({ enum: ConfigReleaseStatus })
  status?: ConfigReleaseStatus;

  @Expose()
  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: 'GEMTEX', description: 'Only the requests of this data source' })
  source?: string;
}

export class ConfigReleaseGetDto {
  @ApiProperty()
  _id: string;

  @ApiProperty({ example: 'GEMTEX' })
  dataSourceKey: string;

  @ApiProperty({ enum: ConfigReleaseKind })
  kind: ConfigReleaseKind;

  @ApiProperty()
  targetId: string;

  @ApiPropertyOptional()
  wave?: string;

  @ApiProperty({ enum: ConfigReleaseStatus })
  status: ConfigReleaseStatus;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  changeNote?: LocalizedTextDto;

  @ApiProperty()
  requestedBy: string;

  @ApiProperty()
  requestedAt: Date;

  @ApiPropertyOptional()
  decidedBy?: string;

  @ApiPropertyOptional()
  decidedAt?: Date;

  @ApiPropertyOptional()
  sendBackReason?: string;

  @ApiPropertyOptional()
  releasedVersion?: number;
}
