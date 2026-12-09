import { ApiPropertyOptional } from '@nestjs/swagger';
import { Expose } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/** A text in German and English. A missing language shows the other language's text. */
export class LocalizedTextDto {
  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  @ApiPropertyOptional({ example: 'GeMTeX-Kohorte' })
  de?: string;

  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  @ApiPropertyOptional({ example: 'GeMTeX cohort' })
  en?: string;
}

/** True when at least one language has a text that is not blank. */
export const hasLocalizedText = (text?: LocalizedTextDto | null): boolean =>
  Boolean(text?.de?.trim() || text?.en?.trim());
