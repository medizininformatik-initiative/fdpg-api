import { Get, Param, Query, UsePipes, ValidationPipe } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { ConfigReleaseService } from './config-release.service';
import { ConfigReleaseGetDto, ConfigReleaseQueryDto } from './dto/config-release.dto';

/** Admin's "Releases" (minimal release). Admin releases, not the FDPG office (`PHASE1-RULES.md` decision 7). */
@ApiController('config-releases')
export class ConfigReleaseController {
  constructor(private readonly configReleaseService: ConfigReleaseService) {}

  @Get()
  @Auth(Role.Admin)
  @UsePipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }))
  @ApiOperation({ summary: 'Lists release requests, oldest first' })
  @ApiOkResponse({ type: ConfigReleaseGetDto, isArray: true })
  async findAll(@Query() query: ConfigReleaseQueryDto): Promise<ConfigReleaseGetDto[]> {
    return this.configReleaseService.findAll(query);
  }

  @Get(':id')
  @Auth(Role.Admin)
  @ApiOperation({ summary: 'Opens one release request' })
  @ApiOkResponse({ type: ConfigReleaseGetDto })
  @ApiNotFoundResponse({ description: 'No release request with this id' })
  async findOne(@Param('id') id: string): Promise<ConfigReleaseGetDto> {
    return this.configReleaseService.findById(id);
  }
}
