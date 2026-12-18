import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsString } from 'class-validator';
import { PlatformIdentifier } from '../enums/platform-identifier.enum';

export class DataSourceItemDto {
  @ApiProperty({ description: 'Title translation key for the data source' })
  @IsString()
  title: string;

  @ApiProperty({ description: 'Description translation key for the data source' })
  @IsString()
  description: string;

  @ApiProperty({ description: 'External link translation key for the data source' })
  @IsString()
  externalLink: string;

  @ApiProperty({
    description: 'Whether new applications can take the data source; false for the retired built-in DIfE',
  })
  @IsBoolean()
  offered: boolean;
}

export type DataSourceDto = {
  [key in PlatformIdentifier]: DataSourceItemDto;
};
