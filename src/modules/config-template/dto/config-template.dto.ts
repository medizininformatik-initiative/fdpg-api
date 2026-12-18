import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDefined, IsObject, IsOptional, ValidateNested } from 'class-validator';
import { TextImageRefDto } from 'src/modules/guide/images/text-image.dto';
import { TEXT_IMAGE_LIMITS } from 'src/modules/guide/images/text-image.enum';
import { ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { TemplateStatus } from '../enum/config-template.enum';

/** The latest release request of a template, from `config-releases`. */
export class ConfigTemplateReleaseRequestDto {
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

  @ApiPropertyOptional({ description: 'Why Admin sent the template back' })
  sendBackReason?: string;
}

/** One uploaded template version of a Method A data source. */
export class ConfigTemplateGetDto {
  @ApiProperty()
  _id: string;

  @ApiProperty({ example: 'GEMTEX' })
  dataSourceKey: string;

  @ApiProperty({ example: 'gemtex-variables.xlsx' })
  fileName: string;

  @ApiProperty()
  fileSize: number;

  @ApiProperty({ enum: SupportedMimetype })
  mimetype: SupportedMimetype;

  @ApiProperty({ description: "True when the header row carries FDPG's template columns" })
  fdpgFormat: boolean;

  @ApiProperty({ type: [String], example: ['Item', 'Description', 'Needed (x)'] })
  columns: string[];

  @ApiPropertyOptional({ description: 'The number Admin’s release gave' })
  version?: number;

  @ApiProperty({ enum: TemplateStatus })
  status: TemplateStatus;

  @ApiProperty()
  uploadedAt: Date;

  @ApiProperty()
  uploadedBy: string;

  @ApiPropertyOptional({ type: ConfigTemplateReleaseRequestDto })
  releaseRequest?: ConfigTemplateReleaseRequestDto;
}

/** What the data source tells researchers about marking the template. */
export class VariableGuidanceGetDto {
  @ApiPropertyOptional({ type: LocalizedTextDto, description: 'Formatted text, cleaned before it was stored' })
  text?: LocalizedTextDto;

  @ApiPropertyOptional({
    type: TextImageRefDto,
    isArray: true,
    description: 'The pictures shown below the text, each with its alternative text in German and English',
  })
  images?: TextImageRefDto[];

  @ApiPropertyOptional()
  updatedAt?: Date;

  @ApiPropertyOptional()
  updatedBy?: string;
}

export class VariableGuidanceUpdateDto {
  @Expose()
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({ type: LocalizedTextDto, description: 'Formatted text; empty removes the guidance' })
  text?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TEXT_IMAGE_LIMITS.guidanceImages)
  @ValidateNested({ each: true })
  @Type(() => TextImageRefDto)
  @ApiPropertyOptional({
    type: TextImageRefDto,
    isArray: true,
    description:
      'The pictures, each uploaded with `POST …/variable-guidance/images` and with its alternative text in German ' +
      'and English. Leaving it out keeps no picture.',
  })
  images?: TextImageRefDto[];
}

export class ConfigTemplateReleaseRequestCreateDto {
  @Expose()
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiProperty({ type: LocalizedTextDto, description: 'What changed, in German or English or both' })
  changeNote: LocalizedTextDto;
}

/** The released template as a researcher sees it on page 3, with the data source's guidance. */
export class OfferedTemplateDto {
  @ApiProperty({ example: 'GEMTEX' })
  dataSourceKey: string;

  @ApiProperty({ description: 'The released version number' })
  version: number;

  @ApiProperty()
  fileName: string;

  @ApiProperty()
  fileSize: number;

  @ApiProperty({ enum: SupportedMimetype })
  mimetype: SupportedMimetype;

  @ApiProperty({ description: "True when the template carries FDPG's columns" })
  fdpgFormat: boolean;

  @ApiProperty({ type: [String], description: 'The header row the template carries, as the upload read it' })
  columns: string[];

  @ApiProperty({ description: 'When Admin released this version' })
  releasedAt: Date;

  @ApiPropertyOptional({ type: VariableGuidanceGetDto })
  guidance?: VariableGuidanceGetDto;
}
