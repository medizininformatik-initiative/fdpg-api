import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsOptional, IsString, IsUUID, MaxLength, ValidateNested } from 'class-validator';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { TEXT_IMAGE_LIMITS } from './text-image.enum';

/** What an upload of a picture returns. The text then refers to the picture by `imageId`. */
export class TextImageUploadedDto {
  @ApiProperty()
  imageId: string;

  @ApiProperty({ enum: [SupportedMimetype.Png, SupportedMimetype.Jpeg, SupportedMimetype.Svg] })
  mimetype: SupportedMimetype;

  @ApiProperty({ description: 'Bytes' })
  size: number;
}

/** The alternative text of a picture, in German and English. Plain text. */
export class TextImageAltDto {
  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(TEXT_IMAGE_LIMITS.altText)
  @ApiPropertyOptional({ example: 'Die neun Schritte des Antrags' })
  de?: string;

  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(TEXT_IMAGE_LIMITS.altText)
  @ApiPropertyOptional({ example: 'The nine steps of the application' })
  en?: string;
}

/** A picture placed in a text: the uploaded picture and its alternative text. */
export class TextImageRefDto {
  @Expose()
  @IsUUID()
  @ApiProperty({ description: 'The id the upload returned' })
  imageId: string;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => TextImageAltDto)
  @ApiPropertyOptional({ type: TextImageAltDto })
  alt?: TextImageAltDto;
}
