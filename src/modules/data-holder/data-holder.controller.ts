import { Body, Delete, Get, HttpCode, Param, Post, UsePipes, ValidationPipe } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';
import { ApiController } from 'src/shared/decorators/api-controller.decorator';
import { Auth } from 'src/shared/decorators/auth.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { DataHolderService } from './data-holder.service';
import { DataHolderCreateDto, DataHolderGetDto } from './dto/data-holder.dto';

/** Admin's shared list of data holders (F1, `PHASE1-RULES.md` decision 4). */
@ApiController('data-holders')
export class DataHolderController {
  constructor(private readonly dataHolderService: DataHolderService) {}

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
