import { Get, Param } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
} from '@nestjs/swagger';
import { APPLICATION_ROLES } from 'src/shared/constants/role.constants';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { ResearcherDictionaryDto, ResearcherWaveFileDetailDto } from './dto/researcher-dictionary.dto';
import { ResearcherDictionaryService } from './service/researcher-dictionary.service';

/**
 * The released data dictionary of a Method B data source, as researchers see it on page 3 (FDPG-32). Read-only, every
 * application role; only released files. Drafts, files waiting for release and check reports stay on
 * `/data-source-configs/:key/wave-files`.
 */
@ApiController('offered-data-sources')
export class ResearcherDictionaryController {
  constructor(private readonly researcherDictionaryService: ResearcherDictionaryService) {}

  @Get(':key/dictionary')
  @Auth(...APPLICATION_ROLES)
  @ApiParam({ name: 'key', example: 'RKI_PANEL' })
  @ApiOperation({
    summary: 'Lists the released wave files of a Method B data source, without their variables',
    description:
      'The current release of each wave, newest wave first; one entry for a data source without waves. Also while ' +
      'the data source is paused, so an application that started with it still shows its variables.',
  })
  @ApiOkResponse({ type: ResearcherDictionaryDto })
  @ApiForbiddenResponse({ description: 'MII, which has no data dictionary' })
  @ApiNotFoundResponse({ description: 'No such data source, or researchers have never been able to choose it' })
  @ApiConflictResponse({ description: 'The data source does not use Method B' })
  async findDictionary(@Param('key') key: string): Promise<ResearcherDictionaryDto> {
    return this.researcherDictionaryService.findDictionary(key);
  }

  @Get(':key/dictionary/:fileId')
  @Auth(...APPLICATION_ROLES)
  @ApiParam({ name: 'key', example: 'RKI_PANEL' })
  @ApiOperation({
    summary: 'Opens one released wave file with its variables',
    description:
      'Also a retired file, which a later release of its wave replaced: an application keeps the file version it ' +
      "was started with. Texts are the file's own, German only, never translated.",
  })
  @ApiOkResponse({ type: ResearcherWaveFileDetailDto })
  @ApiForbiddenResponse({ description: 'MII, which has no data dictionary' })
  @ApiNotFoundResponse({ description: 'No such data source, or no released file with this id' })
  @ApiConflictResponse({ description: 'The data source does not use Method B' })
  async findFile(@Param('key') key: string, @Param('fileId') fileId: string): Promise<ResearcherWaveFileDetailDto> {
    return this.researcherDictionaryService.findFile(key, fileId);
  }
}
