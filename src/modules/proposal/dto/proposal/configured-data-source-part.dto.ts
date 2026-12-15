import { Expose, Transform, Type } from 'class-transformer';
import { IsArray, IsInt, IsObject, IsOptional, IsString, Min, ValidateNested } from 'class-validator';
import { WaveSelectionDto } from './wave-selection.dto';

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

  /** Method B only: the variables chosen per wave (FDPG-32). The server checks them against the released files. */
  @Expose()
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WaveSelectionDto)
  waveSelections?: WaveSelectionDto[];
}
