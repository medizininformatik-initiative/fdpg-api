import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import { hasLocalizedText } from 'src/shared/dto/localized-text.dto';
import { DataHolderCreateDto, DataHolderGetDto } from './dto/data-holder.dto';
import { DataHolder, DataHolderDocument, DataHolderSource } from './schema/data-holder.schema';

@Injectable()
export class DataHolderService {
  constructor(@InjectModel(DataHolder.name) private readonly dataHolderModel: Model<DataHolderDocument>) {}

  async findAll(): Promise<DataHolderGetDto[]> {
    const holders = await this.dataHolderModel.find().sort({ 'name.en': 1, 'name.de': 1 }).lean();
    return holders.map((holder) => this.toDto(holder));
  }

  async create(dto: DataHolderCreateDto): Promise<DataHolderGetDto> {
    if (!hasLocalizedText(dto.name)) {
      throw new BadRequestException('A data holder needs a name in German or English');
    }
    const created = await this.dataHolderModel.create({
      name: { de: dto.name.de?.trim(), en: dto.name.en?.trim() },
      note: dto.note?.trim() || undefined,
      source: dto.source ?? DataHolderSource.Manual,
      hubExternalIdentifier: dto.hubExternalIdentifier?.trim() || undefined,
    });
    return this.toDto(created.toObject());
  }

  /** True when the id names a data holder in the list. */
  async exists(id: string): Promise<boolean> {
    if (!isValidObjectId(id)) {
      return false;
    }
    return (await this.dataHolderModel.exists({ _id: id })) !== null;
  }

  private toDto(holder: DataHolder): DataHolderGetDto {
    return {
      _id: String(holder._id),
      name: holder.name,
      note: holder.note,
      source: holder.source,
      hubExternalIdentifier: holder.hubExternalIdentifier,
      createdAt: holder.createdAt,
    };
  }
}
