import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Request,
  UploadedFile,
  UseInterceptors,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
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
  ApiPayloadTooLargeResponse,
  ApiServiceUnavailableResponse,
  ApiOperation,
  ApiParam,
} from '@nestjs/swagger';
import { rememberRouteUploadLimit } from 'src/exceptions/upload/payload-too-large-exception.filter';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { DataSourceAccess } from 'src/shared/decorators/data-source-access.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { WaveFileGetDto, WaveFileReleaseRequestCreateDto, WaveFileReportDto } from './dto/wave-file.dto';
import { DataDictionaryService, MAX_WAVE_FILE_BYTES } from './service/data-dictionary.service';

const FORMAT_DESCRIPTION =
  'One Frictionless Data Package (v2) per wave, in one JSON file. Variables are the fields of every resource with an ' +
  "inline table schema. FDPG's own properties sit under metadata_fdpg: on the package the wave id (metadata_fdpg.wave; " +
  'absent for a data source without waves); on each field subjects.level_1 (required), subjects.level_2, ' +
  'survey_instrument (a name), and questionnaire and derived_from (each a name or a list of names). The package ' +
  'needs a version. Every Method B data source uses this format (FDPG-31); the full description, with the checks, is ' +
  'docs/data-dictionary-format.md in this repository. ' +
  'PROVISIONAL: the pilot file is not final and TMF has not approved this format.';

/**
 * Method B wave files of a data dictionary (F3, FDPG-30), on `/ds/variables`. A DataSourceAdmin with the key, or
 * Admin. MII is refused for every role. The release is Admin's, in the minimal release.
 */
@ApiController('data-source-configs')
export class DataDictionaryController {
  constructor(private readonly dataDictionaryService: DataDictionaryService) {}

  @Get(':key/wave-files')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'RKI_PANEL' })
  @ApiOperation({ summary: "Lists the data source's wave files, with their status, without variables" })
  @ApiOkResponse({ type: WaveFileGetDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No data source with this key' })
  @ApiConflictResponse({ description: 'The data source does not use Method B' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async findAll(@Param('key') key: string): Promise<WaveFileGetDto[]> {
    return this.dataDictionaryService.findAll(key);
  }

  @Get(':key/wave-files/:id')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'RKI_PANEL' })
  @ApiOperation({ summary: 'Opens one wave file with its check report' })
  @ApiOkResponse({ type: WaveFileReportDto })
  @ApiNotFoundResponse({ description: "No such file for this data source (another data source's file included)" })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async findOne(@Param('key') key: string, @Param('id') id: string): Promise<WaveFileReportDto> {
    return this.dataDictionaryService.findOne(key, id);
  }

  @Post(':key/wave-files')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UseInterceptors(
    FileInterceptor('file', {
      // Below MongoDB's 16 MB document limit, since the stored file holds every variable: a larger file gets 413, not
      // a failed save. The service checks the stored size too, which can be larger than the file. Also below the
      // Kubernetes ingress's 25 MB, so the error reaches the user.
      limits: { fileSize: MAX_WAVE_FILE_BYTES },
      fileFilter: (request, file, callback) => {
        rememberRouteUploadLimit(request, MAX_WAVE_FILE_BYTES);
        // https://github.com/expressjs/multer/pull/1102#issuecomment-1214736616
        if (!/[^\u0000-ÿ]/.test(file.originalname)) {
          file.originalname = Buffer.from(file.originalname, 'latin1').toString('utf8');
        }
        callback(null, true);
      },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] },
  })
  @ApiParam({ name: 'key', example: 'RKI_PANEL' })
  @ApiOperation({
    summary: 'Uploads a wave file: checks it at once and stores it with its report',
    description:
      'Errors block the release, warnings do not. A file with an error is kept so its report can be read. A readable ' +
      'file replaces the unreleased file of the same wave. ' +
      FORMAT_DESCRIPTION,
  })
  @ApiCreatedResponse({ type: WaveFileReportDto })
  @ApiBadRequestResponse({ description: 'No file, or not a JSON text file (upload check)' })
  @ApiConflictResponse({ description: 'A file of the same wave waits for release, or the data source is not Method B' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  @ApiPayloadTooLargeResponse({ description: 'The file is larger than 15 MB, or its stored list would be' })
  @ApiServiceUnavailableResponse({ description: 'The malware scanner is not available (upload check)' })
  async upload(
    @Param('key') key: string,
    @UploadedFile() file: Express.Multer.File,
    @Request() { user }: FdpgRequest,
  ): Promise<WaveFileReportDto> {
    return this.dataDictionaryService.upload(key, file, user);
  }

  @Delete(':key/wave-files/:id')
  @HttpCode(204)
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @ApiParam({ name: 'key', example: 'RKI_PANEL' })
  @ApiOperation({ summary: '"Discard": removes a file that was never requested for release, or was sent back' })
  @ApiNoContentResponse({ description: 'Removed' })
  @ApiNotFoundResponse({ description: 'No such file for this data source' })
  @ApiConflictResponse({ description: 'The file waits for release, is released or retired' })
  async discard(@Param('key') key: string, @Param('id') id: string): Promise<void> {
    return this.dataDictionaryService.discard(key, id);
  }

  @Post(':key/wave-files/:id/release-request')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'RKI_PANEL' })
  @ApiOperation({ summary: '"Request release" with a change note: a WAVE_FILE request for Admin (minimal release)' })
  @ApiCreatedResponse({ type: WaveFileReportDto })
  @ApiBadRequestResponse({ description: 'No change note' })
  @ApiNotFoundResponse({ description: 'No such file for this data source' })
  @ApiConflictResponse({
    description: 'The check found an error, the file is not a draft, or a file of this wave already waits',
  })
  async requestRelease(
    @Param('key') key: string,
    @Param('id') id: string,
    @Body() dto: WaveFileReleaseRequestCreateDto,
    @Request() { user }: FdpgRequest,
  ): Promise<WaveFileReportDto> {
    return this.dataDictionaryService.requestRelease(key, id, dto.changeNote, user);
  }
}
