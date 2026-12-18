import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsDefined, IsObject, ValidateNested } from 'class-validator';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';

/** "Request release" of the open draft (minimal release). */
export class FormVersionReleaseRequestDto {
  @Expose()
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiProperty({ type: LocalizedTextDto, description: 'What changed, in German or English or both' })
  changeNote: LocalizedTextDto;
}
