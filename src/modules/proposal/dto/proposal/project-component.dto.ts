import { ApiProperty } from '@nestjs/swagger';

export class ProjectComponentGetDto {
  @ApiProperty({
    required: false,
    description: 'Absent while the list is derived from the types of use, before LOCATION_CHECK',
  })
  _id?: string;

  @ApiProperty()
  name: string;

  @ApiProperty()
  crossedOut: boolean;
}
