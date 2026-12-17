import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsOptional } from 'class-validator';
import { DueDateEnum } from '../enums/due-date.enum';

// What ProposalMiscService.setDeadlines accepts: the validated body, or dates set in code.
export type DeadlinesInput = Partial<Record<DueDateEnum, Date | string | null>>;

// Body of PUT /proposals/:id/deadlines. A missing or null value means "not set".
export class UpdateDeadlinesDto {
  @ApiProperty({ required: false, nullable: true, type: String, format: 'date-time' })
  @IsOptional()
  @IsDateString()
  [DueDateEnum.DUE_DAYS_FDPG_CHECK]?: string | null;

  @ApiProperty({ required: false, nullable: true, type: String, format: 'date-time' })
  @IsOptional()
  @IsDateString()
  [DueDateEnum.DUE_DAYS_LOCATION_CHECK]?: string | null;

  @ApiProperty({ required: false, nullable: true, type: String, format: 'date-time' })
  @IsOptional()
  @IsDateString()
  [DueDateEnum.DUE_DAYS_LOCATION_CONTRACTING]?: string | null;

  @ApiProperty({ required: false, nullable: true, type: String, format: 'date-time' })
  @IsOptional()
  @IsDateString()
  [DueDateEnum.DUE_DAYS_EXPECT_DATA_DELIVERY]?: string | null;

  @ApiProperty({ required: false, nullable: true, type: String, format: 'date-time' })
  @IsOptional()
  @IsDateString()
  [DueDateEnum.DUE_DAYS_DATA_CORRUPT]?: string | null;

  @ApiProperty({ required: false, nullable: true, type: String, format: 'date-time' })
  @IsOptional()
  @IsDateString()
  [DueDateEnum.DUE_DAYS_FINISHED_PROJECT]?: string | null;
}
