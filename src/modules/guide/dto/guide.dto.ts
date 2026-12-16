import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { GUIDE_LIMITS, GuideBlockType, GuideProblemCode, GuideProblemLevel, GuideState } from '../enum/guide.enum';
import { TextImageAltDto } from '../images/text-image.dto';

/** A text in German and English. Formatted text may hold HTML; the server cleans it before storing. */
export class GuideTextDto {
  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(GUIDE_LIMITS.formattedHtml)
  @ApiPropertyOptional({ example: '<p>Halten Sie Ihr <strong>Ethikvotum</strong> bereit.</p>' })
  de?: string;

  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(GUIDE_LIMITS.formattedHtml)
  @ApiPropertyOptional({ example: '<p>Have your <strong>ethics vote</strong> ready.</p>' })
  en?: string;
}

export class GuideBlockDto {
  @Expose()
  @IsEnum(GuideBlockType)
  @ApiProperty({ enum: GuideBlockType })
  type: GuideBlockType;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => GuideTextDto)
  @ApiPropertyOptional({
    type: GuideTextDto,
    description: 'Heading: plain text. Text and note: formatted text. Not used by a list.',
  })
  text?: GuideTextDto;

  @Expose()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(GUIDE_LIMITS.listItems)
  @ValidateNested({ each: true })
  @Type(() => GuideTextDto)
  @ApiPropertyOptional({ type: GuideTextDto, isArray: true, description: 'List only: plain text per item' })
  items?: GuideTextDto[];

  @Expose()
  @IsOptional()
  @IsUUID()
  @ApiPropertyOptional({ description: 'Image only: the id `POST /guide/images` returned' })
  imageId?: string;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => TextImageAltDto)
  @ApiPropertyOptional({ type: TextImageAltDto, description: 'Image only: the alternative text, plain text' })
  alt?: TextImageAltDto;
}

export class FinalCheckStatementSaveDto {
  @Expose()
  @IsOptional()
  @IsUUID()
  @ApiPropertyOptional({
    description: 'The id of a statement already saved; leave it out for a new statement, the API generates it',
  })
  statementId?: string;

  @Expose()
  @ValidateNested()
  @Type(() => GuideTextDto)
  @ApiProperty({ type: GuideTextDto, description: 'Formatted text' })
  text: GuideTextDto;
}

/** "Save draft": the whole draft, which replaces the stored draft or creates it. */
export class GuideDraftSaveDto {
  @Expose()
  @IsArray()
  @ArrayMaxSize(GUIDE_LIMITS.blocks)
  @ValidateNested({ each: true })
  @Type(() => GuideBlockDto)
  @ApiProperty({ type: GuideBlockDto, isArray: true })
  blocks: GuideBlockDto[];

  @Expose()
  @IsArray()
  @ArrayMaxSize(GUIDE_LIMITS.statements)
  @ValidateNested({ each: true })
  @Type(() => FinalCheckStatementSaveDto)
  @ApiProperty({ type: FinalCheckStatementSaveDto, isArray: true })
  statements: FinalCheckStatementSaveDto[];
}

export class FinalCheckStatementDto {
  @ApiProperty()
  statementId: string;

  @ApiProperty({ type: GuideTextDto })
  text: GuideTextDto;
}

export class GuideProblemDto {
  @ApiProperty({ enum: GuideProblemLevel })
  level: GuideProblemLevel;

  @ApiProperty({ enum: GuideProblemCode })
  code: GuideProblemCode;

  @ApiPropertyOptional({ description: 'The block, counted from 1' })
  block?: number;

  @ApiPropertyOptional({ description: 'The item of a list block, counted from 1' })
  item?: number;

  @ApiPropertyOptional({ description: 'The statement, counted from 1' })
  statement?: number;

  @ApiPropertyOptional({ enum: ['de', 'en'], description: 'The language whose text is missing' })
  language?: 'de' | 'en';
}

/** A released version or the draft of the guide page and the statements. */
export class GuideVersionGetDto {
  @ApiProperty({ enum: GuideState })
  state: GuideState;

  @ApiPropertyOptional({ description: 'Released versions only' })
  version?: number;

  @ApiPropertyOptional({ description: 'The released version a draft started from' })
  basedOnVersion?: number;

  @ApiProperty({ type: GuideBlockDto, isArray: true })
  blocks: GuideBlockDto[];

  @ApiProperty({ type: FinalCheckStatementDto, isArray: true })
  statements: FinalCheckStatementDto[];

  @ApiPropertyOptional()
  updatedAt?: Date;

  @ApiPropertyOptional()
  releasedAt?: Date;
}

/** The draft with what "Release" would say about it. */
export class GuideDraftGetDto extends GuideVersionGetDto {
  @ApiProperty({ type: GuideProblemDto, isArray: true, description: 'Errors first; errors block the release' })
  problems: GuideProblemDto[];
}

/**
 * What a researcher confirms on page 9 with the hand-in of an application to a configured data source: sent as
 * `finalCheck` with the content and the status `FDPG_CHECK` in `PUT /proposals/:id`. The status route refuses that
 * hand-in.
 */
export class FinalCheckHandInDto {
  @Expose()
  @IsOptional()
  @IsInt()
  @Min(1)
  @ApiPropertyOptional({ description: 'The version of the statements shown on page 9; empty when none is released' })
  guideVersion?: number;

  @Expose()
  @IsArray()
  @ArrayMaxSize(GUIDE_LIMITS.statements)
  @IsString({ each: true })
  @ApiProperty({ type: [String], description: 'The ids of the ticked statements' })
  confirmedStatementIds: string[];
}
