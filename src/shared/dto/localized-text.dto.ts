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

/**
 * A name or description of a configured data source, which Admin may fill in from the Health Study Hub (N1, Jira
 * FDPG-26: "Fields filled in from the Hub accept any length"). No length limit per language; the request body limit
 * of 1 MB (`main.ts`) is the only bound. FDPG's own short fields (key, short name) keep their limits.
 */
export class HubLocalizedTextDto {
  @Expose()
  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: 'GeMTeX-Kohorte' })
  de?: string;

  @Expose()
  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: 'GeMTeX cohort' })
  en?: string;
}
