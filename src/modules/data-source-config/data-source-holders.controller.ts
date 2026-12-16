import { Body, Delete, Get, Param, Post, Put, Request, UsePipes, ValidationPipe } from '@nestjs/common';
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
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { DataSourceAccess } from 'src/shared/decorators/data-source-access.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import {
  DataSourceHoldersAddDto,
  DataSourceHoldersDto,
  HolderCandidateDto,
  HolderPeopleUpdateDto,
  HolderPersonDto,
} from './dto/data-source-holders.dto';
import { DataSourceHoldersService } from './service/data-source-holders.service';

/**
 * The page "Data holders" of one data source (FDPG-57; TMF rows E-4 and P): the DataSourceAdmin of the data source,
 * and Admin for every data source, add and remove further data holders from Admin's shared list and assign the people
 * of each. `DataSourceAccessGuard` refuses MII and keys the account does not hold.
 */
@ApiController('data-source-configs')
export class DataSourceHoldersController {
  constructor(private readonly holdersService: DataSourceHoldersService) {}

  @Get(':key/data-holders')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'The data holders of a data source, with their people and the changes',
    description: 'The first data holder comes first. People are read from Keycloak; the mapping is kept in FDPG.',
  })
  @ApiOkResponse({ type: DataSourceHoldersDto })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  @ApiNotFoundResponse({ description: 'No configured data source with this key' })
  async get(@Param('key') key: string): Promise<DataSourceHoldersDto> {
    return this.holdersService.get(key);
  }

  @Get(':key/data-holders/candidates')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'The data holders of the shared list that the data source does not have yet',
    description: 'Names only: what "Add data holder" offers.',
  })
  @ApiOkResponse({ type: HolderCandidateDto, isArray: true })
  async getCandidates(@Param('key') key: string): Promise<HolderCandidateDto[]> {
    return this.holdersService.findCandidates(key);
  }

  @Get(':key/data-holders/people')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'The accounts "Assign people" offers',
    description: 'Accounts with the role DataSourceMember and the key in assignedDataSources, read from Keycloak.',
  })
  @ApiOkResponse({ type: HolderPersonDto, isArray: true })
  async getPeople(@Param('key') key: string): Promise<HolderPersonDto[]> {
    return this.holdersService.findPeople(key);
  }

  @Post(':key/data-holders')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: 'Adds data holders from the shared list; one the data source has stays as it is' })
  @ApiCreatedResponse({ type: DataSourceHoldersDto })
  @ApiBadRequestResponse({ description: 'An id that is not in the shared list' })
  async add(
    @Param('key') key: string,
    @Body() dto: DataSourceHoldersAddDto,
    @Request() { user }: FdpgRequest,
  ): Promise<DataSourceHoldersDto> {
    return this.holdersService.add(key, dto.dataHolderIds, user);
  }

  @Delete(':key/data-holders/:holderId')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Removes a further data holder and its people mapping',
    description: "The people keep their access to the data source: it follows assignedDataSources in Keycloak.",
  })
  @ApiOkResponse({ type: DataSourceHoldersDto })
  @ApiNotFoundResponse({ description: 'Not a data holder of this data source' })
  @ApiConflictResponse({ description: 'The first data holder, which cannot be removed' })
  async remove(
    @Param('key') key: string,
    @Param('holderId') holderId: string,
    @Request() { user }: FdpgRequest,
  ): Promise<DataSourceHoldersDto> {
    return this.holdersService.remove(key, holderId, user);
  }

  @Put(':key/data-holders/:holderId/people')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Sets the people of a data holder',
    description:
      'The list replaces the people of the data holder. Each new account must have the role DataSourceMember and ' +
      'the key in assignedDataSources. Configuration only in Phase 1.',
  })
  @ApiOkResponse({ type: DataSourceHoldersDto })
  @ApiBadRequestResponse({ description: 'An account without the role DataSourceMember and the key' })
  @ApiNotFoundResponse({ description: 'Not a data holder of this data source' })
  async setPeople(
    @Param('key') key: string,
    @Param('holderId') holderId: string,
    @Body() dto: HolderPeopleUpdateDto,
    @Request() { user }: FdpgRequest,
  ): Promise<DataSourceHoldersDto> {
    return this.holdersService.setPeople(key, holderId, dto.accountIds, user);
  }
}
