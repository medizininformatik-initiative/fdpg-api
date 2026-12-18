import { Body, Get, Param, Put, Request, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
} from '@nestjs/swagger';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { DataSourceAccess } from 'src/shared/decorators/data-source-access.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { VariablesFreeTextSettingsGetDto, VariablesFreeTextSettingsSaveDto } from './dto/variables-settings.dto';
import { VariablesSettingsService } from './variables-settings.service';

/**
 * The page-3 settings of the free-text field, on the data source's variables page. A DataSourceAdmin with the
 * key, or Admin; MII is refused for every role. The settings travel with the form version, so they are written
 * into the form draft and reach researchers with Admin's release.
 */
@ApiController('data-source-configs')
export class VariablesSettingsController {
  constructor(private readonly variablesSettingsService: VariablesSettingsService) {}

  @Get(':key/free-text-settings')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: 'Reads the page-3 settings of the free-text field and where they stand' })
  @ApiOkResponse({ type: VariablesFreeTextSettingsGetDto })
  @ApiNotFoundResponse({ description: 'No data source with this key' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async getSettings(@Param('key') key: string): Promise<VariablesFreeTextSettingsGetDto> {
    return this.variablesSettingsService.getSettings(key);
  }

  @Put(':key/free-text-settings')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: '"Save in the draft": writes the settings into the draft and creates it if needed' })
  @ApiOkResponse({ type: VariablesFreeTextSettingsGetDto })
  @ApiNotFoundResponse({ description: 'No data source with this key' })
  @ApiConflictResponse({ description: 'A form version of this data source waits for Admin' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async saveSettings(
    @Param('key') key: string,
    @Body() dto: VariablesFreeTextSettingsSaveDto,
    @Request() { user }: FdpgRequest,
  ): Promise<VariablesFreeTextSettingsGetDto> {
    return this.variablesSettingsService.saveSettings(key, dto, user);
  }
}
