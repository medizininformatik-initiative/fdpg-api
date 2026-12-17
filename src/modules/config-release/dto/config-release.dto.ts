import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  WaveFileChangesDto,
  WaveFileProblemDto,
  WaveFileSummaryDto,
} from 'src/modules/data-dictionary/dto/wave-file.dto';
import { ConfigTemplateGetDto } from 'src/modules/config-template/dto/config-template.dto';
import { FormDefinitionGetDto } from 'src/modules/form-definition/dto/form-definition.dto';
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

  @ApiProperty({ description: 'The user id of the requester' })
  requestedBy: string;

  @ApiPropertyOptional({ description: "The requester's name; absent on requests made before it was stored" })
  requestedByName?: string;

  @ApiProperty()
  requestedAt: Date;

  @ApiPropertyOptional({ description: 'The user id of the deciding Admin' })
  decidedBy?: string;

  @ApiPropertyOptional({ description: "The deciding Admin's name" })
  decidedByName?: string;

  @ApiPropertyOptional()
  decidedAt?: Date;

  @ApiPropertyOptional()
  sendBackReason?: string;

  @ApiPropertyOptional()
  releasedVersion?: number;

  @ApiPropertyOptional({
    description: 'The number a release would have given a form version or a template that Admin sent back',
  })
  sentBackVersion?: number;

  @ApiPropertyOptional({ description: 'The number a release would give now. Form versions and templates only' })
  nextVersion?: number;

  @ApiPropertyOptional({ description: "A wave file's own version, which a release does not change" })
  targetVersion?: string;

  @ApiPropertyOptional({ description: 'The file name of a wave file' })
  targetName?: string;

  @ApiPropertyOptional({ description: 'The number of variables of a wave file' })
  targetVariables?: number;

  @ApiPropertyOptional({ description: 'The target was discarded or replaced after the request was made' })
  targetMissing?: boolean;

  @ApiPropertyOptional({ description: 'The check of the target found an error, so it cannot be released' })
  blocked?: boolean;
}

/** A wave file as the release review shows it: the file, its check report and its changes. */
export class ConfigReleaseWaveFileDto {
  @ApiProperty()
  _id: string;

  @ApiProperty()
  readable: boolean;

  @ApiPropertyOptional({ example: '2024', nullable: true })
  wave: string | null;

  @ApiPropertyOptional({ example: '1.0.0' })
  version?: string;

  @ApiPropertyOptional()
  packageTitle?: string;

  @ApiProperty({ type: WaveFileSummaryDto })
  summary: WaveFileSummaryDto;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  fileSize: number;

  @ApiProperty()
  uploadedAt: Date;

  @ApiProperty({ type: [WaveFileProblemDto] })
  problems: WaveFileProblemDto[];

  @ApiPropertyOptional({ type: WaveFileChangesDto })
  changes?: WaveFileChangesDto;
}

/** One request with the target Admin reviews. */
export class ConfigReleaseDetailDto extends ConfigReleaseGetDto {
  @ApiPropertyOptional({ type: FormDefinitionGetDto, description: 'The form version behind a FORM_VERSION request' })
  formVersion?: FormDefinitionGetDto;

  @ApiPropertyOptional({ type: ConfigReleaseWaveFileDto, description: 'The file behind a WAVE_FILE request' })
  waveFile?: ConfigReleaseWaveFileDto;

  @ApiPropertyOptional({ type: ConfigTemplateGetDto, description: 'The template behind a TEMPLATE request' })
  template?: ConfigTemplateGetDto;
}

export class ConfigReleaseSendBackDto {
  @Expose()
  @IsString()
  @IsNotEmpty()
  @MaxLength(10000)
  @ApiProperty({ description: 'Why the request goes back. The DataSourceAdmin reads it with the request' })
  reason: string;
}
