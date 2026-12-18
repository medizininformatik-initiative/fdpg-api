import {
  Body,
  Get,
  Param,
  ParseIntPipe,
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
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
} from '@nestjs/swagger';
import { Response } from 'express';
import { TextImageUploadedDto } from 'src/modules/guide/images/text-image.dto';
import { textImageMulterOptions, textImageResponse } from 'src/modules/guide/images/text-image-http.util';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { DataSourceAccess } from 'src/shared/decorators/data-source-access.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { FormDefinitionGetDto } from './dto/form-definition.dto';
import { FormGuideTextsSaveDto } from './dto/form-guide-texts.dto';
import { FormGuideTextsService } from './form-guide-texts.service';

/**
 * A data source's notes on the guide page (page 2) and statements on the final check (page 9), FDPG-6. The writes
 * and the editor's pictures refuse MII and a DataSourceAdmin without the key; a released version's pictures are read
 * by every role that reads the released version.
 */
@ApiController('form-definitions')
export class FormGuideTextsController {
  constructor(private readonly formGuideTextsService: FormGuideTextsService) {}

  @Put(':key/draft/guide-texts')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: "Replaces the draft's notes (page 2) and statements (page 9); new statements get their id",
    description: 'Formatted text is cleaned. A picture must have been uploaded for this data source.',
  })
  @ApiOkResponse({ type: FormDefinitionGetDto })
  @ApiBadRequestResponse({ description: 'Too long, an unknown picture or an unknown statement id' })
  @ApiNotFoundResponse({ description: 'The data source has no draft' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async save(
    @Param('key') key: string,
    @Body() dto: FormGuideTextsSaveDto,
    @Request() { user }: FdpgRequest,
  ): Promise<FormDefinitionGetDto> {
    return this.formGuideTextsService.save(key, dto, user);
  }

  @Post(':key/notes-images')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin)
  @UseInterceptors(FileInterceptor('file', textImageMulterOptions()))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] },
  })
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({
    summary: "Uploads a picture for the data source's notes on page 2 (FDPG-6)",
    description:
      'PNG, JPEG or SVG, read from the content of the file. An SVG is stored without script, event handlers or ' +
      'external references. At most 2 MB. Stored as not scanned.',
  })
  @ApiCreatedResponse({ type: TextImageUploadedDto })
  @ApiBadRequestResponse({ description: 'No file, or not a PNG, JPEG or SVG picture' })
  @ApiPayloadTooLargeResponse({ description: 'The file is larger than 2 MB' })
  @ApiForbiddenResponse({ description: 'MII, or a key that is not assigned to the account' })
  async uploadImage(
    @Param('key') key: string,
    @UploadedFile() file: Express.Multer.File,
    @Request() { user }: FdpgRequest,
  ): Promise<TextImageUploadedDto> {
    return this.formGuideTextsService.uploadImage(key, file, user);
  }

  /** The FDPG office reads it for "Preview as researcher", as it reads the forms there. */
  @Get(':key/notes-images/:imageId')
  @DataSourceAccess(Role.DataSourceAdmin, Role.Admin, Role.FdpgMember)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiParam({ name: 'imageId' })
  @ApiOperation({ summary: 'A picture uploaded for the notes, for the editor, the preview and the release review' })
  @ApiOkResponse({ description: 'The picture, as PNG, JPEG or SVG' })
  @ApiNotFoundResponse({ description: 'No such picture for this data source' })
  async getImage(
    @Param('key') key: string,
    @Param('imageId') imageId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return textImageResponse(response, await this.formGuideTextsService.readImage(key, imageId));
  }

  @Get(':key/versions/:version/notes-images/:imageId')
  @Auth(...APPLICATION_ROLES, Role.DataSourceAdmin)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiParam({ name: 'version', example: 1 })
  @ApiParam({ name: 'imageId' })
  @ApiOperation({ summary: "A picture of a released form version's notes, as page 2 shows it (FDPG-6)" })
  @ApiOkResponse({ description: 'The picture, as PNG, JPEG or SVG' })
  @ApiNotFoundResponse({ description: "The picture is not in this released version's notes" })
  async getReleasedImage(
    @Param('key') key: string,
    @Param('version', ParseIntPipe) version: number,
    @Param('imageId') imageId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return textImageResponse(response, await this.formGuideTextsService.readReleasedImage(key, version, imageId));
  }
}
