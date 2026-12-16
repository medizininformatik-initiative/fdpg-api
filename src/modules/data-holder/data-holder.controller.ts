import {
  Body,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseBoolPipe,
  Post,
  Query,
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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { templateMulterOptions } from 'src/modules/config-template/template-http.util';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { DataHolderImportService } from './data-holder-import.service';
import { DataHolderService } from './data-holder.service';
import { DataHolderCreateDto, DataHolderGetDto, DataHolderImportDto } from './dto/data-holder.dto';

/** Admin's shared list of data holders (F1, `PHASE1-RULES.md` decision 4). */
@ApiController('data-holders')
export class DataHolderController {
  constructor(
    private readonly dataHolderService: DataHolderService,
    private readonly dataHolderImportService: DataHolderImportService,
  ) {}

  @Get()
  @Auth(Role.Admin)
  @ApiOperation({ summary: 'Lists every data holder in the shared list' })
  @ApiOkResponse({ type: DataHolderGetDto, isArray: true })
  async findAll(): Promise<DataHolderGetDto[]> {
    return this.dataHolderService.findAll();
  }

  @Post()
  @Auth(Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiOperation({
    summary: 'Adds a data holder to the shared list',
    description:
      'By hand, a name already in the list answers 409. Taken over from a Hub contributor (source ' +
      'HUB_CONTRIBUTOR with hubExternalIdentifier), the organisation must be a contributor of that record; ' +
      'when the list already has it, the existing entry is returned.',
  })
  @ApiCreatedResponse({ type: DataHolderGetDto })
  @ApiConflictResponse({ description: 'A data holder with this name is already in the list' })
  async create(@Body() dto: DataHolderCreateDto): Promise<DataHolderGetDto> {
    return this.dataHolderService.create(dto);
  }

  @Post('import')
  @Auth(Role.Admin)
  @UseInterceptors(FileInterceptor('file', templateMulterOptions()))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] },
  })
  @ApiQuery({ name: 'preview', required: false, type: Boolean, description: 'true: read the file, store nothing' })
  @ApiOperation({
    summary: 'Imports data holders into the shared list from a spreadsheet (.xlsx or .csv)',
    description:
      'The first row holds "Name (English)", "Name (German)" and, optionally, "Note"; further columns are ignored. ' +
      'A name already in the list, or repeated in the file, is skipped. Imported data holders get the source IMPORT ' +
      'and the file name. With preview=true nothing is stored.',
  })
  @ApiCreatedResponse({ type: DataHolderImportDto })
  @ApiBadRequestResponse({
    description: 'No file, a type the import does not take, a content that contradicts the type, or no name column',
  })
  @ApiPayloadTooLargeResponse({ description: 'The file is larger than 10 MB' })
  @ApiServiceUnavailableResponse({ description: 'The malware scanner is switched on but not available' })
  async import(
    @UploadedFile() file: Express.Multer.File,
    @Query('preview', new ParseBoolPipe({ optional: true })) preview?: boolean,
  ): Promise<DataHolderImportDto> {
    return this.dataHolderImportService.import(file, preview === true);
  }

  @Delete(':id')
  @Auth(Role.Admin)
  @HttpCode(204)
  @ApiOperation({ summary: 'Removes a data holder that nothing uses' })
  @ApiNoContentResponse({ description: 'Removed' })
  @ApiNotFoundResponse({ description: 'The data holder is not in the list' })
  @ApiConflictResponse({ description: 'A data source or an approved Hub record waiting for one uses it' })
  async remove(@Param('id') id: string): Promise<void> {
    await this.dataHolderService.remove(id);
  }
}
