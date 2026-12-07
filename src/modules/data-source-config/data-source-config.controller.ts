import { Get, Param, Request } from '@nestjs/common';
import { ApiForbiddenResponse, ApiOkResponse, ApiOperation, ApiParam } from '@nestjs/swagger';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { DataSourceAccess } from 'src/shared/decorators/data-source-access.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { DataSourceConfigKeyDto } from './dto/data-source-config-key.dto';

/**
 * Configuration of data sources by their DataSourceAdmins (FA-36).
 *
 * The configuration itself (form, texts, template, dictionary, data holders) comes with later tickets;
 * these routes give the DataSourceAdmin's start page its data sources and prove the access rule.
 */
@ApiController('data-source-configs')
export class DataSourceConfigController {
  @Get()
  @DataSourceAccess(Role.DataSourceAdmin)
  @ApiOperation({
    summary: 'Lists the data sources the signed-in DataSourceAdmin configures',
    description:
      "The keys in the account's assignedDataSources, without MII. Requires the selected role DataSourceAdmin.",
  })
  @ApiOkResponse({ type: DataSourceConfigKeyDto, isArray: true })
  getMine(@Request() { user }: FdpgRequest): DataSourceConfigKeyDto[] {
    return (user.dataSourceKeys ?? []).filter((key) => key !== PlatformIdentifier.Mii).map((key) => ({ key }));
  }

  @Get(':key')
  @DataSourceAccess(Role.DataSourceAdmin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Opens the configuration of one data source',
    description:
      "Requires the selected role DataSourceAdmin and the key in the account's assignedDataSources. MII is refused for every role.",
  })
  @ApiOkResponse({ type: DataSourceConfigKeyDto })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  getOne(@Param('key') key: string): DataSourceConfigKeyDto {
    return { key: key.trim().toUpperCase() };
  }
}
