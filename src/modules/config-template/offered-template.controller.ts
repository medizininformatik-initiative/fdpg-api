import { Get, Header, NotFoundException, Param, Res, StreamableFile } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiParam } from '@nestjs/swagger';
import { Response } from 'express';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { OfferedTemplateDto } from './dto/config-template.dto';
import { ConfigTemplateService } from './service/config-template.service';
import { textImageResponse } from 'src/modules/guide/images/text-image-http.util';
import { fileResponse } from './template-http.util';

/**
 * The released template of a Method A data source, as researchers read it. Only released versions of
 * data sources researchers can see are served here, never a draft or a version waiting for release.
 */
@ApiController('offered-data-sources')
export class OfferedTemplateController {
  constructor(
    private readonly configTemplateService: ConfigTemplateService,
    private readonly dataSourceConfigService: DataSourceConfigService,
  ) {}

  @Get(':key/template')
  @Auth(...APPLICATION_ROLES)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: "The released template of a data source, with the data source's guidance" })
  @ApiOkResponse({ type: OfferedTemplateDto })
  @ApiNotFoundResponse({ description: 'No such data source for researchers, or it has no released template' })
  async findReleased(@Param('key') key: string): Promise<OfferedTemplateDto> {
    await this.dataSourceConfigService.findForResearchers(key);
    const template = await this.configTemplateService.findReleased(key);
    if (!template) {
      throw new NotFoundException(`${key} has no released template`);
    }
    return template;
  }

  @Get(':key/guidance-images/:imageId')
  @Auth(...APPLICATION_ROLES)
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiParam({ name: 'imageId' })
  @ApiOperation({ summary: "A picture of the data source's saved guidance for researchers, shown on page 3 (FDPG-28)" })
  @ApiOkResponse({ description: 'The picture, as PNG, JPEG or SVG' })
  @ApiNotFoundResponse({ description: 'No such data source for researchers, or the picture is not in its guidance' })
  async getGuidanceImage(
    @Param('key') key: string,
    @Param('imageId') imageId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    await this.dataSourceConfigService.findForResearchers(key);
    return textImageResponse(response, await this.configTemplateService.readOfferedGuidanceImage(key, imageId));
  }

  @Get(':key/template/file')
  @Auth(...APPLICATION_ROLES)
  @Header('Access-Control-Expose-Headers', 'Content-Disposition')
  @ApiParam({ name: 'key', example: 'GEMTEX' })
  @ApiOperation({ summary: '"Download template": the released file, for the researcher to mark' })
  @ApiOkResponse({ description: 'The file' })
  @ApiNotFoundResponse({ description: 'No such data source for researchers, or it has no released template' })
  async download(@Param('key') key: string, @Res({ passthrough: true }) response: Response): Promise<StreamableFile> {
    await this.dataSourceConfigService.findForResearchers(key);
    return fileResponse(response, await this.configTemplateService.downloadReleased(key));
  }
}
