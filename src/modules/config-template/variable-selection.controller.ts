import {
  Delete,
  Get,
  Header,
  Param,
  Post,
  Request,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { Response } from 'express';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { VariableSelectionDto } from './dto/variable-file.dto';
import { VariableSelectionService } from './service/variable-selection.service';
import { fileResponse, templateMulterOptions } from './template-http.util';

/**
 * The roles that open an application and read what it holds. Admin is deliberately not among them: it
 * configures data sources and decides releases, and `validateProposalAccess` has no rule for it, so a route
 * that admitted it would grant every application to it unchecked. The list matches the proposal uploads.
 */
const APPLICATION_READERS = APPLICATION_ROLES.filter((role) => role !== Role.Admin);

/**
 * Page 3's Method A part of an application: the marked template a researcher uploads, and the template version
 * the application keeps. Whether the right rows are marked is checked elsewhere, not by this route.
 *
 * Everyone who may open the application may read the file; only the roles that fill an application in may
 * replace or remove it, and only while it is still being written.
 */
@ApiController('proposals', undefined, 'variable selection')
export class VariableSelectionController {
  constructor(private readonly variableSelectionService: VariableSelectionService) {}

  @Get(':id/variable-selection/:key')
  @Auth(...APPLICATION_READERS)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: "What page 3 shows: the released template, its guidance and the application's file" })
  @ApiOkResponse({ type: VariableSelectionDto })
  @ApiNotFoundResponse({ description: 'No such application, or it does not hold this data source' })
  async find(
    @Param('id') id: string,
    @Param('key') key: string,
    @Request() { user }: FdpgRequest,
  ): Promise<VariableSelectionDto> {
    return this.variableSelectionService.find(id, key, user);
  }

  @Post(':id/variable-selection/:key')
  @Auth(Role.Researcher, Role.RegisteringMember)
  @UseInterceptors(FileInterceptor('file', templateMulterOptions()))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] },
  })
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: 'Uploads the marked template and records the template version it was made from',
    description:
      'Takes .xlsx, .ods and .csv up to 10 MB; .xls and .xlsm are refused. A new upload replaces the one before. A ' +
      'file made from an older template version is kept and only marked as out of date.',
  })
  @ApiCreatedResponse({ type: VariableSelectionDto })
  @ApiBadRequestResponse({ description: 'No file, or a type page 3 does not take (upload check)' })
  @ApiConflictResponse({ description: 'The data source has no released template' })
  @ApiPayloadTooLargeResponse({ description: 'The file is larger than 10 MB' })
  @ApiServiceUnavailableResponse({ description: 'The malware scanner is not available (upload check)' })
  async upload(
    @Param('id') id: string,
    @Param('key') key: string,
    @UploadedFile() file: Express.Multer.File,
    @Request() { user }: FdpgRequest,
  ): Promise<VariableSelectionDto> {
    return this.variableSelectionService.upload(id, key, file, user);
  }

  @Get(':id/variable-selection/:key/file')
  @Auth(...APPLICATION_READERS)
  @Header('Access-Control-Expose-Headers', 'Content-Disposition')
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: 'Downloads the marked template the application holds' })
  @ApiOkResponse({ description: 'The file' })
  @ApiNotFoundResponse({ description: 'The application holds no marked template' })
  async download(
    @Param('id') id: string,
    @Param('key') key: string,
    @Request() { user }: FdpgRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return fileResponse(response, await this.variableSelectionService.download(id, key, user));
  }

  @Delete(':id/variable-selection/:key')
  @Auth(Role.Researcher, Role.RegisteringMember)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: 'Removes the marked template, so another one can be uploaded' })
  @ApiOkResponse({ type: VariableSelectionDto })
  @ApiNotFoundResponse({ description: 'No such application, or it does not hold this data source' })
  async remove(
    @Param('id') id: string,
    @Param('key') key: string,
    @Request() { user }: FdpgRequest,
  ): Promise<VariableSelectionDto> {
    return this.variableSelectionService.remove(id, key, user);
  }
}
