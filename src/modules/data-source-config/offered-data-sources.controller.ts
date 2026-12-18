import { Get, Param, Query, UsePipes, ValidationPipe } from '@nestjs/common';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam } from '@nestjs/swagger';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { OfferedDataSourceDto, OfferedDataSourceQueryDto } from './dto/data-source-config.dto';
import { DataSourceConfigService } from './service/data-source-config.service';

/**
 * The configured data sources as researchers see them on page 1 (FDPG-26). Read-only, without the configuration:
 * no draft, nothing waiting for release, no data source in setup. MII and the retired built-in DIfE stay in
 * `GET /config/data-sources`.
 */
@ApiController('offered-data-sources')
export class OfferedDataSourcesController {
  constructor(private readonly dataSourceConfigService: DataSourceConfigService) {}

  @Get()
  @Auth(...APPLICATION_ROLES)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiOperation({
    summary: 'Lists the configured data sources researchers can choose on page 1',
    description:
      'Every data source with "Active" on, its first form version released and, for Method A or B, its template or ' +
      'a wave file released. A paused data source is left out. The search and "titles only" narrow the list ' +
      '(FDPG-27); the page applies the data-holder filter to the answer itself.',
  })
  @ApiOkResponse({ type: OfferedDataSourceDto, isArray: true })
  @ApiBadRequestResponse({
    description: 'A search longer than 200 characters, a malformed filter or another parameter',
  })
  async getAll(@Query() query: OfferedDataSourceQueryDto): Promise<OfferedDataSourceDto[]> {
    return this.dataSourceConfigService.findOffered(query);
  }

  @Get(':key')
  @Auth(...APPLICATION_ROLES)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Opens one configured data source as researchers see it',
    description: 'Also while paused, so an application that started with it still shows its name.',
  })
  @ApiOkResponse({ type: OfferedDataSourceDto })
  @ApiNotFoundResponse({ description: 'No such data source, or researchers have never been able to choose it' })
  async getOne(@Param('key') key: string): Promise<OfferedDataSourceDto> {
    return this.dataSourceConfigService.findForResearchers(key);
  }
}
