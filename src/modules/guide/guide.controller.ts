import {
  Body,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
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
  ApiParam,
  ApiPayloadTooLargeResponse,
} from '@nestjs/swagger';
import { Response } from 'express';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { GuideDraftGetDto, GuideDraftSaveDto, GuideVersionGetDto } from './dto/guide.dto';
import { GuideService } from './guide.service';
import { TextImageUploadedDto } from './images/text-image.dto';
import { TextImageKind } from './images/text-image.enum';
import { textImageMulterOptions, textImageResponse } from './images/text-image-http.util';
import { TextImageService } from './images/text-image.service';

/**
 * The shared guide page (page 2) and final-check statements (page 9) of applications to configured data sources
 * (FDPG-6). Admin edits and releases them; the FDPG office does not. Every application role reads the released
 * version, and so does DataSourceAdmin, for pages 2 and 9 of "Preview as researcher" (FDPG-17). The routes mirror FDPG-7's proposed `_global` form definition (`INTERFACES.md` section 12).
 */
@ApiController('guide')
export class GuideController {
  constructor(
    private readonly guideService: GuideService,
    private readonly textImageService: TextImageService,
  ) {}

  @Get('current')
  @Auth(...APPLICATION_ROLES, Role.DataSourceAdmin)
  @ApiOperation({ summary: 'The released guide page and statements (newest version)' })
  @ApiOkResponse({ type: GuideVersionGetDto })
  @ApiNotFoundResponse({ description: 'Nothing has been released yet' })
  async getCurrent(): Promise<GuideVersionGetDto> {
    return this.guideService.getCurrent();
  }

  @Get('draft')
  @Auth(Role.Admin)
  @ApiOperation({ summary: "Opens Admin's draft, with what the release would say about it" })
  @ApiOkResponse({ type: GuideDraftGetDto })
  @ApiNotFoundResponse({ description: 'There is no draft' })
  async getDraft(): Promise<GuideDraftGetDto> {
    return this.guideService.getDraft();
  }

  @Put('draft')
  @Auth(Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiOperation({
    summary: 'Creates the draft or replaces its content',
    description:
      'Formatted text (text and note blocks, statements) is cleaned before it is stored: paragraphs, headings 1 to 3, ' +
      'bold, italic, underline, links (http, https, mailto) and lists only. New statements get their id.',
  })
  @ApiOkResponse({ type: GuideDraftGetDto })
  @ApiBadRequestResponse({ description: 'A text is too long, or a statement id is unknown or used twice' })
  async saveDraft(@Body() dto: GuideDraftSaveDto, @Request() { user }: FdpgRequest): Promise<GuideDraftGetDto> {
    // An image block may only name a picture uploaded for the guide.
    await this.textImageService.assertKnown(TextImageKind.Guide, GuideService.imageIdsOf(dto));
    return this.guideService.saveDraft(dto, user);
  }

  @Post('images')
  @Auth(Role.Admin)
  @UseInterceptors(FileInterceptor('file', textImageMulterOptions()))
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } }, required: ['file'] },
  })
  @ApiOperation({
    summary: 'Uploads a picture for an image block of the draft (FDPG-6)',
    description:
      'PNG, JPEG or SVG, read from the content of the file; every other type is refused. An SVG is stored without ' +
      'script, event handlers or external references. At most 2 MB. ' +
      'While scanning is off the file is stored and recorded as not scanned.',
  })
  @ApiCreatedResponse({ type: TextImageUploadedDto })
  @ApiBadRequestResponse({ description: 'No file, or not a PNG, JPEG or SVG picture' })
  @ApiPayloadTooLargeResponse({ description: 'The file is larger than 2 MB' })
  async uploadImage(
    @UploadedFile() file: Express.Multer.File,
    @Request() { user }: FdpgRequest,
  ): Promise<TextImageUploadedDto> {
    return this.textImageService.store(TextImageKind.Guide, file, user);
  }

  @Get('images/:imageId')
  @Auth(...APPLICATION_ROLES, Role.DataSourceAdmin)
  @ApiParam({ name: 'imageId' })
  @ApiOperation({
    summary: 'A picture of the guide page',
    description:
      'Admin reads every picture of the guide, the draft included. Every other role reads only the pictures of the ' +
      'newest released version, as it reads that version.',
  })
  @ApiOkResponse({ description: 'The picture, as PNG, JPEG or SVG' })
  @ApiNotFoundResponse({ description: 'No such picture, or not in the released version' })
  async getImage(
    @Param('imageId') imageId: string,
    @Request() { user }: FdpgRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    if (!user.roles?.includes(Role.Admin) && !(await this.guideService.isImageReleased(imageId))) {
      throw new NotFoundException('No such picture');
    }
    return textImageResponse(response, await this.textImageService.read(TextImageKind.Guide, imageId));
  }

  @Delete('draft')
  @Auth(Role.Admin)
  @HttpCode(204)
  @ApiOperation({ summary: '"Discard draft"' })
  @ApiNoContentResponse({ description: 'Discarded' })
  @ApiNotFoundResponse({ description: 'There is no draft' })
  async discardDraft(): Promise<void> {
    await this.guideService.discardDraft();
  }

  @Post('draft/deploy')
  @Auth(Role.Admin)
  @HttpCode(200)
  @ApiOperation({
    summary: '"Release": the draft becomes the next version',
    description: 'New applications show it at once; handed-in applications keep the statements they confirmed.',
  })
  @ApiOkResponse({ type: GuideVersionGetDto })
  @ApiBadRequestResponse({ description: 'The draft has errors (`problems`)' })
  @ApiNotFoundResponse({ description: 'There is no draft' })
  @ApiConflictResponse({ description: 'The draft changed during the release, or a release ran at the same time' })
  async deployDraft(@Request() { user }: FdpgRequest): Promise<GuideVersionGetDto> {
    return this.guideService.deployDraft(user);
  }
}
