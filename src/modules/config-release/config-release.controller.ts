import { Body, Get, HttpCode, Param, Post, Query, Request, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { DataSourceAccess } from 'src/shared/decorators/data-source-access.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { ConfigReleaseService } from './config-release.service';
import {
  ConfigReleaseDetailDto,
  ConfigReleaseGetDto,
  ConfigReleaseQueryDto,
  ConfigReleaseSendBackDto,
} from './dto/config-release.dto';

/**
 * Admin's "Releases" (minimal release). Admin releases, not the FDPG office.
 * A DataSourceAdmin reads the requests of its own data sources and decides none. MII is refused for every role.
 *
 * These routes carry no `:key`, so the data source access guard can only check the selected role here. Which
 * data sources a DataSourceAdmin may read is decided in the service, by the same rule the guard applies.
 */
@ApiController('config-releases')
export class ConfigReleaseController {
  constructor(private readonly configReleaseService: ConfigReleaseService) {}

  @Get()
  @DataSourceAccess(Role.Admin, Role.DataSourceAdmin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiOperation({ summary: 'Lists release requests, oldest first' })
  @ApiOkResponse({ type: ConfigReleaseGetDto, isArray: true })
  @ApiForbiddenResponse({ description: 'MII, or a data source that is not assigned to the account' })
  async findAll(
    @Query() query: ConfigReleaseQueryDto,
    @Request() { user }: FdpgRequest,
  ): Promise<ConfigReleaseGetDto[]> {
    return this.configReleaseService.findAll(query, user);
  }

  @Get(':id')
  @DataSourceAccess(Role.Admin, Role.DataSourceAdmin)
  @ApiOperation({ summary: 'Opens one release request with the target Admin reviews' })
  @ApiOkResponse({ type: ConfigReleaseDetailDto })
  @ApiNotFoundResponse({ description: 'No release request with this id' })
  @ApiForbiddenResponse({ description: 'MII, or a data source that is not assigned to the account' })
  async findOne(@Param('id') id: string, @Request() { user }: FdpgRequest): Promise<ConfigReleaseDetailDto> {
    return this.configReleaseService.findById(id, user);
  }

  @Post(':id/release')
  @HttpCode(200)
  @Auth(Role.Admin)
  @ApiOperation({ summary: 'Releases the request: the version gets its number and never changes again' })
  @ApiOkResponse({ type: ConfigReleaseDetailDto })
  @ApiConflictResponse({ description: 'Already decided, the check failed, or the target is gone' })
  async release(@Param('id') id: string, @Request() { user }: FdpgRequest): Promise<ConfigReleaseDetailDto> {
    return this.configReleaseService.release(id, user);
  }

  @Post(':id/send-back')
  @HttpCode(200)
  @Auth(Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiOperation({ summary: 'Sends the request back with a reason; the draft stays with the DataSourceAdmin' })
  @ApiOkResponse({ type: ConfigReleaseDetailDto })
  @ApiConflictResponse({ description: 'The request has already been decided' })
  async sendBack(
    @Param('id') id: string,
    @Body() dto: ConfigReleaseSendBackDto,
    @Request() { user }: FdpgRequest,
  ): Promise<ConfigReleaseDetailDto> {
    return this.configReleaseService.sendBack(id, dto.reason, user);
  }
}
