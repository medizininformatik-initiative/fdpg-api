import { Expose, Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { WaveSelectionDto } from './wave-selection.dto';

/** A bound on the chosen data holders of one part, so one application cannot grow without bound. */
export const MAX_CHOSEN_DATA_HOLDERS = 200;

/**
 * The part of an application that belongs to one configured data source (FDPG-7). Owner: the form track.
 * The rules for the answers come with FDPG-7, FDPG-9 and FDPG-10.
 */
export class ConfiguredDataSourcePartDto {
  @Expose()
  @IsString()
  key: string;

  @Expose()
  @IsInt()
  @Min(1)
  formVersion: number;

  /**
   * Answers by field id. The field ids are not known to the class, so the object is taken over as sent;
   * without the transform, `excludeExtraneousValues` would drop every answer.
   */
  @Expose()
  @Transform(({ obj }) => obj?.answers, { toClassOnly: true })
  @IsOptional()
  @IsObject()
  answers?: Record<string, unknown>;

  /**
   * The free-text answer of page 3. Sent with the application like an answer; the server trims it, checks its
   * length and, at the hand-in, that it is there when the data source asks for it.
   */
  @Expose()
  @IsOptional()
  @IsString()
  variableText?: string;

  /** Method B only: the variables chosen per wave (FDPG-32). The server checks them against the released files. */
  @Expose()
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WaveSelectionDto)
  waveSelections?: WaveSelectionDto[];

  /**
   * The data holders the researcher asks (FDPG-26). Absent means "All data holders". The server keeps only data
   * holders of the data source and drops the choice where the data source has one data holder.
   */
  @Expose()
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_CHOSEN_DATA_HOLDERS)
  @IsString({ each: true })
  dataHolderIds?: string[];

  /** True once the researcher has opened the data source's tab of notes on page 2 (FDPG-6). */
  @Expose()
  @IsOptional()
  @IsBoolean()
  notesOpened?: boolean;
}
