import { Expose, Transform } from 'class-transformer';
import { IsInt, IsObject, IsOptional, IsString, Min } from 'class-validator';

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
}
