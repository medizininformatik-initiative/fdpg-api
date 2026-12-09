import { Body, Get, Param, Post, Request, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
} from '@nestjs/swagger';
import { normalizeDataSourceKey, RESERVED_DATA_SOURCE_KEYS } from 'src/shared/constants/data-source-key.constants';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { DataSourceAccess } from 'src/shared/decorators/data-source-access.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { DataSourceConfigCreateDto, DataSourceConfigGetDto } from './dto/data-source-config.dto';
import { DataSourceConfigService } from './service/data-source-config.service';

/**
 * Configured data sources (F1, FA-36). Admin creates and sees every record; a DataSourceAdmin sees the
 * data sources whose keys are in the account's `assignedDataSources`. MII is refused for every role.
 */
@ApiController('data-source-configs')
export class DataSourceConfigController {
  constructor(private readonly dataSourceConfigService: DataSourceConfigService) {}

  @Get()
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiOperation({
    summary: 'Lists configured data sources',
    description:
      "Admin: every record. DataSourceAdmin: one entry per key in the account's assignedDataSources, without the built-in MII; " +
      'an entry without a record holds only the key.',
  })
  @ApiOkResponse({ type: DataSourceConfigGetDto, isArray: true })
  async getAll(@Request() { user }: FdpgRequest): Promise<DataSourceConfigGetDto[]> {
    if (user.singleKnownRole === Role.Admin) {
      return this.dataSourceConfigService.findAll();
    }
    const keys = (user.dataSourceKeys ?? []).filter((key) => !RESERVED_DATA_SOURCE_KEYS.includes(key));
    return this.dataSourceConfigService.findForKeys(keys);
  }

  @Get(':key')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Opens one configured data source',
    description:
      "Admin, or a DataSourceAdmin with the key in the account's assignedDataSources. MII is refused for every role. " +
      'A DataSourceAdmin gets only the key while no record exists; Admin gets 404.',
  })
  @ApiOkResponse({ type: DataSourceConfigGetDto })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  @ApiNotFoundResponse({ description: 'Admin: no record with this key' })
  async getOne(@Param('key') rawKey: string, @Request() { user }: FdpgRequest): Promise<DataSourceConfigGetDto> {
    if (user.singleKnownRole === Role.Admin) {
      return this.dataSourceConfigService.getByKey(rawKey);
    }
    return (await this.dataSourceConfigService.findByKey(rawKey)) ?? { key: normalizeDataSourceKey(rawKey) };
  }

  @Post()
  @Auth(Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiOperation({
    summary: 'Creates a configured data source',
    description: 'From an approved Health Study Hub record or by hand. The status starts as IN_SETUP.',
  })
  @ApiCreatedResponse({ type: DataSourceConfigGetDto })
  @ApiConflictResponse({ description: 'The key or the Hub record already has a data source' })
  async create(@Body() dto: DataSourceConfigCreateDto): Promise<DataSourceConfigGetDto> {
    return this.dataSourceConfigService.create(dto);
  }
}
