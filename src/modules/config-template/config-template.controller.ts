import {
  Body,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Put,
  Request,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { DataSourceAccess } from 'src/shared/decorators/data-source-access.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import {
  ConfigTemplateGetDto,
  ConfigTemplateReleaseRequestCreateDto,
  VariableGuidanceGetDto,
  VariableGuidanceUpdateDto,
} from './dto/config-template.dto';
import { TextImageUploadedDto } from 'src/modules/guide/images/text-image.dto';
import { textImageMulterOptions, textImageResponse } from 'src/modules/guide/images/text-image-http.util';
import { fileResponse, templateMulterOptions } from './template-http.util';
import { ConfigTemplateService } from './service/config-template.service';

const FORMAT_DESCRIPTION =
  'The template is a spreadsheet (.xlsx) or a delimited text file (.csv); a workbook with macros is refused. A file ' +
  'whose header row carries the columns "Item", "Description" and "Needed (x)" is in FDPG’s template format, ' +
  'anything else is the data source’s own layout, which is accepted without an error and without a warning. ' +
  'The three column names are provisional.';

/**
 * The Method A template of a data source, on `/ds/variables`. A DataSourceAdmin with the key, or Admin.
 * MII is refused for every role. The release is Admin's, in the minimal release.
 */
@ApiController('data-source-configs')
export class ConfigTemplateController {
  constructor(private readonly configTemplateService: ConfigTemplateService) {}

  @Get(':key/templates')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: "Lists the data source's template versions, newest upload first" })
  @ApiOkResponse({ type: ConfigTemplateGetDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No data source with this key' })
  @ApiConflictResponse({ description: 'The data source does not use Method A' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async findAll(@Param('key') key: string): Promise<ConfigTemplateGetDto[]> {
    return this.configTemplateService.findAll(key);
  }

  @Get(':key/variable-guidance')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: 'Reads the guidance for researchers that page 3 shows' })
  @ApiOkResponse({ type: VariableGuidanceGetDto })
  async findGuidance(@Param('key') key: string): Promise<VariableGuidanceGetDto> {
    return this.configTemplateService.findGuidance(key);
  }

  @Put(':key/variable-guidance')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Replaces the guidance for researchers',
    description:
      'The guidance applies as soon as it is saved; it goes through no release. The text is cleaned before it is ' +
      'stored, and text without visible characters removes the guidance.',
  })
  @ApiOkResponse({ type: VariableGuidanceGetDto })
  async saveGuidance(
    @Param('key') key: string,
    @Body() dto: VariableGuidanceUpdateDto,
    @Request() { user }: FdpgRequest,
  ): Promise<VariableGuidanceGetDto> {
    return this.configTemplateService.saveGuidance(key, dto, user);
  }

  @Post(':key/variable-guidance/images')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UseInterceptors(FileInterceptor('file', textImageMulterOptions()))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] },
  })
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Uploads a picture for the guidance for researchers (FDPG-28)',
    description:
      'PNG, JPEG or SVG, read from the content of the file; every other type is refused. An SVG is stored without ' +
      'script, event handlers or external references. At most 2 MB. ' +
      'The picture shows on page 3 once the guidance is saved with it. While scanning is off the file is stored and ' +
      'recorded as not scanned.',
  })
  @ApiCreatedResponse({ type: TextImageUploadedDto })
  @ApiBadRequestResponse({ description: 'No file, or not a PNG, JPEG or SVG picture' })
  @ApiPayloadTooLargeResponse({ description: 'The file is larger than 2 MB' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async uploadGuidanceImage(
    @Param('key') key: string,
    @UploadedFile() file: Express.Multer.File,
    @Request() { user }: FdpgRequest,
  ): Promise<TextImageUploadedDto> {
    return this.configTemplateService.uploadGuidanceImage(key, file, user);
  }

  @Get(':key/variable-guidance/images/:imageId')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiParam({ name: 'imageId' })
  @ApiOperation({ summary: 'A picture uploaded for the guidance, saved or not, for the editor' })
  @ApiOkResponse({ description: 'The picture, as PNG, JPEG or SVG' })
  @ApiNotFoundResponse({ description: 'No such picture for this data source' })
  async getGuidanceImage(
    @Param('key') key: string,
    @Param('imageId') imageId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return textImageResponse(response, await this.configTemplateService.readGuidanceImage(key, imageId));
  }

  @Post(':key/templates')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UseInterceptors(FileInterceptor('file', templateMulterOptions()))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] },
  })
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Uploads a new version of the template and reads whether it is in FDPG’s format',
    description:
      'The upload replaces the version that is still a draft or was sent back. It is refused while a template of ' +
      'this data source waits for release. ' +
      FORMAT_DESCRIPTION,
  })
  @ApiCreatedResponse({ type: ConfigTemplateGetDto })
  @ApiBadRequestResponse({ description: 'No file, a type the template does not take, or a workbook with macros' })
  @ApiConflictResponse({ description: 'A template waits for release, or the data source is not Method A' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  @ApiPayloadTooLargeResponse({ description: 'The file is larger than 10 MB' })
  @ApiServiceUnavailableResponse({ description: 'The malware scanner is not available (upload check)' })
  async upload(
    @Param('key') key: string,
    @UploadedFile() file: Express.Multer.File,
    @Request() { user }: FdpgRequest,
  ): Promise<ConfigTemplateGetDto> {
    return this.configTemplateService.upload(key, file, user);
  }

  @Get(':key/templates/:id/file')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @Header('Access-Control-Expose-Headers', 'Content-Disposition')
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: 'Downloads one template version, for the data source and for Admin’s review' })
  @ApiOkResponse({ description: 'The file' })
  @ApiNotFoundResponse({ description: "No such template for this data source (another data source's id included)" })
  async download(
    @Param('key') key: string,
    @Param('id') id: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return fileResponse(response, await this.configTemplateService.download(key, id));
  }

  @Delete(':key/templates/:id')
  @HttpCode(204)
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: '"Discard": removes a template that was never released' })
  @ApiNoContentResponse({ description: 'Removed' })
  @ApiNotFoundResponse({ description: 'No such template for this data source' })
  @ApiConflictResponse({ description: 'The template waits for release, is released or retired' })
  async discard(@Param('key') key: string, @Param('id') id: string): Promise<void> {
    return this.configTemplateService.discard(key, id);
  }

  @Post(':key/templates/:id/release-request')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: '"Request release" with a change note: a TEMPLATE request for Admin (minimal release)' })
  @ApiCreatedResponse({ type: ConfigTemplateGetDto })
  @ApiBadRequestResponse({ description: 'No change note' })
  @ApiNotFoundResponse({ description: 'No such template for this data source' })
  @ApiConflictResponse({ description: 'The template is not a draft, or one of this data source already waits' })
  async requestRelease(
    @Param('key') key: string,
    @Param('id') id: string,
    @Body() dto: ConfigTemplateReleaseRequestCreateDto,
    @Request() { user }: FdpgRequest,
  ): Promise<ConfigTemplateGetDto> {
    return this.configTemplateService.requestRelease(key, id, dto.changeNote, user);
  }
}
