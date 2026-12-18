import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsDefined, IsObject, ValidateNested } from 'class-validator';
import { ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { ProblemCode, ProblemLevel, WaveFileStatus } from '../enum/data-dictionary.enum';

export class WaveFileProblemDto {
  @ApiProperty({ enum: ProblemLevel })
  level: ProblemLevel;

  @ApiProperty({ enum: ProblemCode, description: 'The web app shows the text of `dataDictionary.problem.<code>`' })
  code: ProblemCode;

  @ApiPropertyOptional({ example: 'resources[0].schema.fields[3].constraints.minimum' })
  path?: string;

  @ApiPropertyOptional({ example: 'age' })
  variable?: string;

  @ApiPropertyOptional({ description: 'Values the message names; texts from the file as they are' })
  params?: Record<string, unknown>;
}

export class WaveFileSummaryDto {
  @ApiProperty()
  variables: number;

  @ApiProperty({ description: 'Distinct level_1 texts' })
  level1: number;

  @ApiProperty({ description: 'Distinct level_1 and level_2 pairs' })
  level2: number;

  @ApiProperty({ type: [String], example: ['A', 'B', 'SD'] })
  questionnaires: string[];

  @ApiProperty()
  errors: number;

  @ApiProperty()
  warnings: number;
}

export class WaveFileChangesDto {
  @ApiProperty({ description: 'The released file of the same wave the upload was compared with' })
  againstFileId: string;

  @ApiPropertyOptional({ example: '1.0.0' })
  againstVersion?: string;

  @ApiProperty({ type: [String] })
  added: string[];

  @ApiProperty({ type: [String] })
  removed: string[];

  @ApiProperty({ type: [String] })
  changed: string[];
}

/** The latest release request of a file, from `config-releases`. */
export class WaveFileReleaseRequestDto {
  @ApiProperty()
  _id: string;

  @ApiProperty({ enum: ConfigReleaseStatus })
  status: ConfigReleaseStatus;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  changeNote?: LocalizedTextDto;

  @ApiProperty()
  requestedAt: Date;

  @ApiPropertyOptional()
  decidedAt?: Date;

  @ApiPropertyOptional({ description: 'Why Admin sent it back' })
  sendBackReason?: string;
}

/** One wave file without its variables. */
export class WaveFileGetDto {
  @ApiProperty()
  _id: string;

  @ApiProperty({ example: 'RKI_PANEL' })
  dataSourceKey: string;

  @ApiProperty({ description: 'False when the file is not valid JSON or not a readable Data Package' })
  readable: boolean;

  @ApiPropertyOptional({ example: '2024', nullable: true, description: 'Empty for a data source without waves' })
  wave: string | null;

  @ApiPropertyOptional({ example: '1.0.0' })
  version?: string;

  @ApiPropertyOptional({ example: 'panel-2024' })
  packageName?: string;

  @ApiPropertyOptional()
  packageTitle?: string;

  @ApiProperty({ enum: WaveFileStatus })
  status: WaveFileStatus;

  @ApiProperty({ type: WaveFileSummaryDto })
  summary: WaveFileSummaryDto;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  fileSize: number;

  @ApiProperty()
  uploadedAt: Date;

  @ApiPropertyOptional({ type: WaveFileReleaseRequestDto })
  releaseRequest?: WaveFileReleaseRequestDto;
}

/** One wave file with its check report. */
export class WaveFileReportDto extends WaveFileGetDto {
  @ApiProperty({ type: [WaveFileProblemDto], description: 'Every problem, errors first, in file order' })
  problems: WaveFileProblemDto[];

  @ApiPropertyOptional({ type: WaveFileChangesDto })
  changes?: WaveFileChangesDto;
}

export class WaveFileReleaseRequestCreateDto {
  @Expose()
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiProperty({ type: LocalizedTextDto, description: 'What changed, in German or English or both' })
  changeNote: LocalizedTextDto;
}
