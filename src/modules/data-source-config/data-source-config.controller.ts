import { Body, Get, Param, Patch, Post, Request, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  ApiBadRequestResponse,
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
import {
  DataSourceConfigActiveDto,
  DataSourceConfigCreateDto,
  DataSourceConfigGetDto,
  DataSourceConfigKeyChangeDto,
  DataSourceConfigUpdateDto,
  DataSourceKeyAccountDto,
} from './dto/data-source-config.dto';
import { DataSourceReadinessDto, WithdrawnDecisionDto } from './dto/data-source-holders.dto';
import { DataSourceConfigService } from './service/data-source-config.service';

/**
 * Configured data sources (F1, FA-36). Admin creates and sees every record; a DataSourceAdmin sees the
 * data sources whose keys are in the account's `assignedDataSources`. The FDPG office only lists them, for the
 * form preview (FDPG-17). MII is refused for every role.
 */
@ApiController('data-source-configs')
export class DataSourceConfigController {
  constructor(private readonly dataSourceConfigService: DataSourceConfigService) {}

  @Get()
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin, Role.FdpgMember)
  @ApiOperation({
    summary: 'Lists configured data sources',
    description:
      "Admin: every record. DataSourceAdmin: one entry per key in the account's assignedDataSources, without the built-in MII; " +
      'an entry without a record holds only the key. FdpgMember: every record with its key, names, status and variable method only, ' +
      'to choose the form it previews (FDPG-17).',
  })
  @ApiOkResponse({ type: DataSourceConfigGetDto, isArray: true })
  async getAll(@Request() { user }: FdpgRequest): Promise<DataSourceConfigGetDto[]> {
    if (user.singleKnownRole === Role.Admin) {
      return this.dataSourceConfigService.findAll();
    }
    if (user.singleKnownRole === Role.FdpgMember) {
      const records = await this.dataSourceConfigService.findAll();
      return records.map(({ key, shortName, name, status, variableMethod }) => ({
        key,
        shortName,
        name,
        status,
        variableMethod,
      }));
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
    description:
      'From an approved Health Study Hub record or by hand. The status starts as IN_SETUP. From a Hub record, every ' +
      'data holder chosen at approval is kept, after the first one.',
  })
  @ApiCreatedResponse({ type: DataSourceConfigGetDto })
  @ApiConflictResponse({ description: 'The key or the Hub record already has a data source' })
  async create(
    @Body() dto: DataSourceConfigCreateDto,
    @Request() { user }: FdpgRequest,
  ): Promise<DataSourceConfigGetDto> {
    return this.dataSourceConfigService.create(dto, user);
  }

  @Patch(':key')
  @DataSourceAccess(Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Edits the short name, the names, the description and the questionnaire every participant answered',
    description:
      'Admin only. Fields left out stay as they are. A sync never changes them. `questionnaireAnsweredByAll` only ' +
      'for a data source with Method B (FDPG-31).',
  })
  @ApiOkResponse({ type: DataSourceConfigGetDto })
  @ApiNotFoundResponse({ description: 'No record with this key' })
  @ApiBadRequestResponse({ description: '`questionnaireAnsweredByAll` for a data source without Method B' })
  async update(@Param('key') rawKey: string, @Body() dto: DataSourceConfigUpdateDto): Promise<DataSourceConfigGetDto> {
    return this.dataSourceConfigService.update(rawKey, dto);
  }

  @Patch(':key/key')
  @DataSourceAccess(Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Changes the key of a data source in setup',
    description:
      'Admin only, while the status is IN_SETUP (never switched on). Rewrites the form drafts, versions and ' +
      'releases with the new key. Keycloak accounts keep the old key: read them first with GET /{key}/accounts.',
  })
  @ApiOkResponse({ type: DataSourceConfigGetDto })
  @ApiBadRequestResponse({ description: 'The new key has the wrong format or is MII' })
  @ApiNotFoundResponse({ description: 'No record with this key' })
  @ApiConflictResponse({ description: 'The new key is taken, or the data source was switched on before' })
  async changeKey(
    @Param('key') rawKey: string,
    @Body() dto: DataSourceConfigKeyChangeDto,
  ): Promise<DataSourceConfigGetDto> {
    return this.dataSourceConfigService.changeKey(rawKey, dto.key);
  }

  @Get(':key/accounts')
  @DataSourceAccess(Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Lists the Keycloak accounts that hold the key',
    description:
      'Admin only. Accounts with role DataSourceAdmin or DataSourceMember and the key in assignedDataSources, ' +
      'read from Keycloak. Shown as a warning before a key change; FDPG does not change them.',
  })
  @ApiOkResponse({ type: DataSourceKeyAccountDto, isArray: true })
  async getAccounts(@Param('key') rawKey: string): Promise<DataSourceKeyAccountDto[]> {
    return this.dataSourceConfigService.findAccountsWithKey(rawKey);
  }

  @Patch(':key/active')
  @DataSourceAccess(Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Switches a data source on or off for researchers',
    description:
      'Admin only. On sets ACTIVE; off sets PAUSED, or keeps IN_SETUP for a data source never switched on. ' +
      'From the first switch-on the key never changes.',
  })
  @ApiOkResponse({ type: DataSourceConfigGetDto })
  @ApiNotFoundResponse({ description: 'No record with this key' })
  async setActive(
    @Param('key') rawKey: string,
    @Body() dto: DataSourceConfigActiveDto,
  ): Promise<DataSourceConfigGetDto> {
    return this.dataSourceConfigService.setActive(rawKey, dto.active);
  }

  @Get(':key/readiness')
  @DataSourceAccess(Role.Admin, Role.DataSourceAdmin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: '"Before researchers see it": the four steps and their state',
    description:
      'Admin, or a DataSourceAdmin with the key in the account\'s assignedDataSources (the start page "My data ' +
      'source", FDPG-13). A DataSourceAdmin with access, the released template or data dictionary (Method C needs ' +
      'none), the first released form version, and "Active". The account step is UNKNOWN when Keycloak cannot be read.',
  })
  @ApiOkResponse({ type: DataSourceReadinessDto })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  @ApiNotFoundResponse({ description: 'No record with this key' })
  async getReadiness(@Param('key') rawKey: string): Promise<DataSourceReadinessDto> {
    return this.dataSourceConfigService.getReadiness(rawKey);
  }

  @Patch(':key/withdrawn-decision')
  @DataSourceAccess(Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Records Admin\'s choice on a data source whose Hub record was withdrawn',
    description:
      'Admin only. KEEP_VISIBLE changes nothing. HIDE pauses an active data source, as the "Active" switch does. ' +
      'The choice goes into the change log.',
  })
  @ApiOkResponse({ type: DataSourceConfigGetDto })
  @ApiNotFoundResponse({ description: 'No record with this key' })
  @ApiConflictResponse({ description: 'The Hub record of this data source was not withdrawn' })
  async decideWithdrawn(
    @Param('key') rawKey: string,
    @Body() dto: WithdrawnDecisionDto,
    @Request() { user }: FdpgRequest,
  ): Promise<DataSourceConfigGetDto> {
    return this.dataSourceConfigService.decideWithdrawn(rawKey, dto.choice, user);
  }
}
