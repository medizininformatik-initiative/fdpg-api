import { Body, Delete, Get, HttpCode, Post, Put, Request, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { FdpgRequest } from 'src/shared/types/request-user.interface';
import { GuideDraftGetDto, GuideDraftSaveDto, GuideVersionGetDto } from './dto/guide.dto';
import { GuideService } from './guide.service';

/**
 * The shared guide page (page 2) and final-check statements (page 9) of applications to configured data sources
 * (FDPG-6). Admin edits and releases them; the FDPG office does not. Every application role reads the released
 * version, and so does DataSourceAdmin, for pages 2 and 9 of "Preview as researcher" (FDPG-17). The routes mirror FDPG-7's proposed `_global` form definition (`INTERFACES.md` section 12).
 */
@ApiController('guide')
export class GuideController {
  constructor(private readonly guideService: GuideService) {}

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
    return this.guideService.saveDraft(dto, user);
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
