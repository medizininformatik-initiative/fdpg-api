import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, ValidateNested } from 'class-validator';
import { FinalCheckStatementSaveDto, GuideBlockDto } from 'src/modules/guide/dto/guide.dto';
import { GUIDE_LIMITS } from 'src/modules/guide/enum/guide.enum';

/**
 * Body of `PUT /form-definitions/:key/draft/guide-texts` (FDPG-6): the data source's notes on the guide page (page 2)
 * and its statements on the final check (page 9). Replaces both in the open draft. The same blocks and limits as the
 * shared guide.
 */
export class FormGuideTextsSaveDto {
  @Expose()
  @IsArray()
  @ArrayMaxSize(GUIDE_LIMITS.blocks)
  @ValidateNested({ each: true })
  @Type(() => GuideBlockDto)
  @ApiProperty({ type: GuideBlockDto, isArray: true })
  notes: GuideBlockDto[];

  @Expose()
  @IsArray()
  @ArrayMaxSize(GUIDE_LIMITS.statements)
  @ValidateNested({ each: true })
  @Type(() => FinalCheckStatementSaveDto)
  @ApiProperty({ type: FinalCheckStatementSaveDto, isArray: true })
  statements: FinalCheckStatementSaveDto[];
}
