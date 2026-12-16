import { Body, Get, HttpCode, Param, ParseIntPipe, Post, Put, Request, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
} from '@nestjs/swagger';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { DataSourceAccess } from 'src/shared/decorators/data-source-access.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import {
  BasicFieldDto,
  FormDefinitionGetDto,
  FormDraftSaveDto,
  FormValidationResultDto,
} from './dto/form-definition.dto';
import { FormVersionReleaseRequestDto } from './dto/form-version.dto';
import { FormDefinitionService } from './form-definition.service';
import { FormVersionService } from './form-version.service';

/**
 * The application forms of configured data sources (FDPG-7). Every route with a key refuses MII for
 * every role, and a DataSourceAdmin without the key in `assignedDataSources`.
 */
@ApiController('form-definitions')
export class FormDefinitionController {
  constructor(
    private readonly formDefinitionService: FormDefinitionService,
    private readonly formVersionService: FormVersionService,
  ) {}

  /** The catalogue is the same for every data source: the wizard and the form editor read it. */
  @Get('basic-fields')
  @Auth(...APPLICATION_ROLES, Role.DataSourceAdmin)
  @ApiOperation({ summary: 'The basic-field catalogue from D2 (FDPG-7); labels come from the web app' })
  @ApiOkResponse({ type: BasicFieldDto, isArray: true })
  getBasicFields(): BasicFieldDto[] {
    return this.formDefinitionService.getBasicFields();
  }

  /**
   * The form version an application was started with (FDPG-7): the wizard, the details pages and the preview
   * read it. A released version is the form researchers fill in, so every role that works on applications may
   * read it, and the DataSourceAdmin too. No key check: a released version is what every researcher sees.
   */
  @Get(':key/versions/:version')
  @Auth(...APPLICATION_ROLES, Role.DataSourceAdmin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiParam({ name: 'version', example: 1 })
  @ApiOperation({ summary: "Reads one released version of a data source's form" })
  @ApiOkResponse({ type: FormDefinitionGetDto })
  @ApiNotFoundResponse({ description: 'The data source has no released version with this number' })
  async getReleasedVersion(
    @Param('key') key: string,
    @Param('version', ParseIntPipe) version: number,
  ): Promise<FormDefinitionGetDto> {
    return this.formDefinitionService.getReleasedVersion(key, version);
  }

  /** The only route of this controller the FDPG office reaches with a key: it reads, and changes nothing. */
  @Get(':key/preview')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin, Role.FdpgMember)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'The forms "Preview as researcher" offers: the live version, the one waiting for release, the draft',
    description: 'In this order, and only those that exist (FDPG-17). An empty list when the data source has no form.',
  })
  @ApiOkResponse({ type: FormDefinitionGetDto, isArray: true })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async getPreviewForms(@Param('key') key: string): Promise<FormDefinitionGetDto[]> {
    return this.formDefinitionService.getPreviewForms(key);
  }

  @Get(':key/draft')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: "Opens the data source's draft" })
  @ApiOkResponse({ type: FormDefinitionGetDto })
  @ApiNotFoundResponse({ description: 'The data source has no draft' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async getDraft(@Param('key') key: string): Promise<FormDefinitionGetDto> {
    return this.formDefinitionService.getDraft(key);
  }

  @Put(':key/draft')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: 'Creates the draft or replaces its content; new elements get their field id' })
  @ApiOkResponse({ type: FormDefinitionGetDto })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async saveDraft(
    @Param('key') key: string,
    @Body() dto: FormDraftSaveDto,
    @Request() { user }: FdpgRequest,
  ): Promise<FormDefinitionGetDto> {
    return this.formDefinitionService.saveDraft(key, dto, user);
  }

  @Post(':key/draft/validate')
  @HttpCode(200)
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: '"Check for problems": errors block a release request, warnings do not' })
  @ApiOkResponse({ type: FormValidationResultDto })
  @ApiNotFoundResponse({ description: 'The data source has no draft' })
  async validateDraft(@Param('key') key: string): Promise<FormValidationResultDto> {
    return this.formDefinitionService.validateDraft(key);
  }

  @Post(':key/draft/release-request')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: '"Request release": the draft waits for Admin and a new draft can be started' })
  @ApiOkResponse({ type: FormDefinitionGetDto })
  @ApiNotFoundResponse({ description: 'The data source has no draft' })
  @ApiConflictResponse({ description: 'The check found an error, or a form version already waits' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async requestRelease(
    @Param('key') key: string,
    @Body() dto: FormVersionReleaseRequestDto,
    @Request() { user }: FdpgRequest,
  ): Promise<FormDefinitionGetDto> {
    return this.formVersionService.requestRelease(key, dto, user);
  }
}
