import { ApiProperty } from '@nestjs/swagger';

/** A data source the signed-in DataSourceAdmin configures, identified by its key in `assignedDataSources`. */
export class DataSourceConfigKeyDto {
  @ApiProperty({ example: 'GEMTEX', description: 'The data source key, upper case' })
  key: string;
}
