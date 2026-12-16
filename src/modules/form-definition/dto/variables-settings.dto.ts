import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import { LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import { METHOD_C_DESCRIPTION_MAX_LENGTH } from '../constants/variables-settings.constants';
import { VariablesSettingsSource } from '../enum/variables-settings.enum';

/** The description above the free-text field, which is longer than a label and shorter than an answer. */
export class MethodCDescriptionDto {
  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(METHOD_C_DESCRIPTION_MAX_LENGTH)
  @ApiPropertyOptional({ maxLength: METHOD_C_DESCRIPTION_MAX_LENGTH })
  de?: string;

  @Expose()
  @IsOptional()
  @IsString()
  @MaxLength(METHOD_C_DESCRIPTION_MAX_LENGTH)
  @ApiPropertyOptional({ maxLength: METHOD_C_DESCRIPTION_MAX_LENGTH })
  en?: string;
}

/**
 * Body of `PUT /data-source-configs/:key/free-text-settings`. Every field is optional; what is left out is
 * cleared, so the page sends the settings as it shows them.
 */
export class VariablesFreeTextSettingsSaveDto {
  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => MethodCDescriptionDto)
  @ApiPropertyOptional({ type: MethodCDescriptionDto, description: 'Method C only: the text above the field' })
  methodCDescription?: MethodCDescriptionDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => LocalizedTextDto)
  @ApiPropertyOptional({
    type: LocalizedTextDto,
    description: 'Method A and B only: the label instead of "Anything else about the data you need?"',
  })
  freeTextLabel?: LocalizedTextDto;

  @Expose()
  @IsOptional()
  @ValidateNested()
  @Type(() => MethodCDescriptionDto)
  @ApiPropertyOptional({
    type: MethodCDescriptionDto,
    description: 'Method A and B only: the info text behind the field\'s "?" (FDPG-61)',
  })
  freeTextInfo?: MethodCDescriptionDto;

  @Expose()
  @IsOptional()
  @IsBoolean()
  @ApiPropertyOptional({
    default: false,
    description: "Method A and B only: whether the answer is required. Method C's answer always is.",
  })
  freeTextRequired?: boolean;
}

/** Answer of `GET` and `PUT /data-source-configs/:key/free-text-settings`. */
export class VariablesFreeTextSettingsGetDto {
  @ApiProperty({ example: 'GEMTEX' })
  key: string;

  @ApiProperty({ enum: VariableMethod })
  variableMethod: VariableMethod;

  @ApiProperty({ enum: VariablesSettingsSource, description: 'Which document these settings come from' })
  source: VariablesSettingsSource;

  @ApiPropertyOptional({ description: 'The version number when the settings come from a released version' })
  version?: number;

  @ApiProperty({ description: 'False while a form version waits for Admin' })
  editable: boolean;

  @ApiPropertyOptional({ type: MethodCDescriptionDto })
  methodCDescription?: MethodCDescriptionDto;

  @ApiPropertyOptional({ type: LocalizedTextDto })
  freeTextLabel?: LocalizedTextDto;

  @ApiPropertyOptional({ type: MethodCDescriptionDto })
  freeTextInfo?: MethodCDescriptionDto;

  @ApiProperty()
  freeTextRequired: boolean;
}
