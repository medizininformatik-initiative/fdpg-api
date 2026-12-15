import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { OfferedTemplateDto } from './config-template.dto';

/** The marked template an application holds for one configured data source. */
export class VariableFileDto {
  @ApiProperty()
  fileName: string;

  @ApiProperty()
  fileSize: number;

  @ApiProperty({ enum: SupportedMimetype })
  mimetype: SupportedMimetype;

  @ApiProperty({ description: 'The template version the file was made from' })
  templateVersion: number;

  @ApiProperty()
  uploadedAt: Date;
}

/** Page 3's Method A part: what to download, what the researcher uploaded, and whether it is still current. */
export class VariableSelectionDto {
  @ApiProperty({ example: 'GEMTEX' })
  key: string;

  @ApiPropertyOptional({ type: OfferedTemplateDto, description: 'Absent while no template is released' })
  template?: OfferedTemplateDto;

  @ApiPropertyOptional({ type: VariableFileDto })
  file?: VariableFileDto;

  @ApiProperty({
    description: 'True when the uploaded file was made from a template version older than the released one',
  })
  outdated: boolean;
}
