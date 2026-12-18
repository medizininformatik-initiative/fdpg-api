import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { cleanGuideBlock, cleanStatementList, imageIdsOfBlocks } from 'src/modules/guide/guide-content.util';
import { TextImageUploadedDto } from 'src/modules/guide/images/text-image.dto';
import { TextImageKind } from 'src/modules/guide/images/text-image.enum';
import { TextImageFile, TextImageService } from 'src/modules/guide/images/text-image.service';
import { normalizeDataSourceKey } from 'src/shared/constants/data-source-key.constants';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { FormGuideTextsSaveDto } from './dto/form-guide-texts.dto';
import { FormDefinitionState } from './enum/form-definition.enum';
import { FormDefinitionService } from './form-definition.service';
import { FormDefinition, FormDefinitionDocument } from './schema/form-definition.schema';

/**
 * A data source's notes on the guide page (page 2) and its statements on the final check (page 9), FDPG-6. The
 * DataSourceAdmin drafts them in the form editor like the other pages; they are released with the form version, so an
 * application shows those of the form version it holds. They have their own save, so the editor's save of the
 * questions and this one never overwrite each other.
 */
@Injectable()
export class FormGuideTextsService {
  constructor(
    @InjectModel(FormDefinition.name) private readonly formModel: Model<FormDefinitionDocument>,
    private readonly formDefinitionService: FormDefinitionService,
    private readonly textImageService: TextImageService,
  ) {}

  /** Replaces the notes and statements of the open draft (404 while there is none). New statements get their id. */
  async save(rawKey: string, dto: FormGuideTextsSaveDto, user: Pick<IRequestUser, 'userId'>) {
    const key = normalizeDataSourceKey(rawKey);
    const notes = dto.notes.map((block, index) => cleanGuideBlock(block, index));
    await this.textImageService.assertKnown(TextImageKind.FormNotes, imageIdsOfBlocks(notes), key);
    // A statement keeps its id across drafts and versions of the same data source, never of another one.
    const knownIds = new Set<string>(
      await this.formModel.distinct('statements.statementId', { dataSourceKey: key }).exec(),
    );
    const statements = cleanStatementList(dto.statements, knownIds);
    const saved = await this.formModel
      .findOneAndUpdate({ openDraftOf: key }, { $set: { notes, statements, updatedBy: user.userId } })
      .lean()
      .exec();
    if (!saved) {
      throw new NotFoundException(`Data source ${key} has no draft`);
    }
    return this.formDefinitionService.getDraft(key);
  }

  /** "Add picture" in the notes. */
  uploadImage(rawKey: string, file: Express.Multer.File | undefined, user: IRequestUser): Promise<TextImageUploadedDto> {
    return this.textImageService.store(TextImageKind.FormNotes, file, user, normalizeDataSourceKey(rawKey));
  }

  /** A picture uploaded for the data source's notes, for its editor, its preview and Admin's release review. */
  readImage(rawKey: string, imageId: string): Promise<TextImageFile> {
    return this.textImageService.read(TextImageKind.FormNotes, imageId, normalizeDataSourceKey(rawKey));
  }

  /** A picture of a released form version's notes, as researchers see it on page 2 (404 for any other). */
  async readReleasedImage(rawKey: string, version: number, imageId: string): Promise<TextImageFile> {
    const key = normalizeDataSourceKey(rawKey);
    const shown = await this.formModel
      .exists({ dataSourceKey: key, state: FormDefinitionState.Released, version, 'notes.imageId': String(imageId) })
      .exec();
    if (!shown) {
      throw new NotFoundException('No such picture');
    }
    return this.textImageService.read(TextImageKind.FormNotes, imageId, key);
  }
}
