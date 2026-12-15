import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';

/** The most variables one wave selection can hold: more than any wave file has (the RKI Panel's 2024 file has 576). */
export const WAVE_SELECTION_MAX_VARIABLES = 5000;

/**
 * The variables chosen from one wave file of a Method B data source (FDPG-32). The researcher sends `fileId` and
 * `variables`; the server fills `wave` and `version` from the file and refuses a file that is not released, or a
 * name the file does not hold.
 */
export class WaveSelectionDto {
  @Expose()
  @IsString()
  @MaxLength(64)
  @ApiProperty({ description: 'A released wave file of the data source' })
  fileId: string;

  @Expose()
  @IsOptional()
  @IsString()
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2024',
    description: 'Set by the server from the file; null for a data source without waves',
  })
  wave?: string | null;

  @Expose()
  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: '1.0', description: 'Set by the server from the file' })
  version?: string;

  @Expose()
  @IsArray()
  @ArrayMaxSize(WAVE_SELECTION_MAX_VARIABLES)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  @ApiProperty({ type: [String], example: ['age', 'sex'] })
  variables: string[];
}
