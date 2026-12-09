import { Body, Get, Post, UsePipes, ValidationPipe } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation } from '@nestjs/swagger';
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
  @ApiOperation({ summary: 'Adds a data holder to the shared list' })
  @ApiCreatedResponse({ type: DataHolderGetDto })
  async create(@Body() dto: DataHolderCreateDto): Promise<DataHolderGetDto> {
    return this.dataHolderService.create(dto);
  }
}
