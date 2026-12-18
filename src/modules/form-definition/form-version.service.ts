import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, mongo } from 'mongoose';
import { ConfigReleaseService } from 'src/modules/config-release/config-release.service';
import { ConfigReleaseKind } from 'src/modules/config-release/enum/config-release.enum';
import { ConfigRelease } from 'src/modules/config-release/schema/config-release.schema';
import { normalizeDataSourceKey } from 'src/shared/constants/data-source-key.constants';
import { hasLocalizedText } from 'src/shared/dto/localized-text.dto';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { FormDefinitionGetDto } from './dto/form-definition.dto';
import { FormVersionReleaseRequestDto } from './dto/form-version.dto';
import { EDITABLE_FORM_STATES, FormDefinitionState } from './enum/form-definition.enum';
import { FormDefinitionService } from './form-definition.service';
import { FormDefinition, FormDefinitionDocument } from './schema/form-definition.schema';
import { guideBlocksDto, guideStatementsDto } from '../guide/guide-content.util';

/**
 * The state changes of a form version: "Request release", Admin's release and Admin's send-back.
 *
 * A released document is never written again. The draft route works on the document that carries
 * `openDraftOf`, which a release request clears, so a change after a request starts a new draft and
 * cannot reach the version that is waiting or released.
 */
@Injectable()
export class FormVersionService {
  private readonly logger = new Logger(FormVersionService.name);

  constructor(
    @InjectModel(FormDefinition.name) private readonly formModel: Model<FormDefinitionDocument>,
    private readonly formDefinitionService: FormDefinitionService,
    @Inject(forwardRef(() => ConfigReleaseService)) private readonly configReleaseService: ConfigReleaseService,
  ) {}

  /**
   * "Request release". The open draft becomes the version that waits, and `openDraftOf` is cleared
   * so the DataSourceAdmin can start the next draft at once.
   */
  async requestRelease(
    rawKey: string,
    dto: FormVersionReleaseRequestDto,
    user: IRequestUser,
  ): Promise<FormDefinitionGetDto> {
    const key = normalizeDataSourceKey(rawKey);
    if (!hasLocalizedText(dto.changeNote)) {
      throw new BadRequestException('A release request needs a change note in German or English');
    }

    const draft = await this.formModel.findOne({ openDraftOf: key }).lean();
    if (!draft) {
      throw new NotFoundException(`Data source ${key} has no draft`);
    }
    if (!EDITABLE_FORM_STATES.includes(draft.state)) {
      throw new ConflictException(`A form that is ${draft.state} cannot be requested for release`);
    }

    const problems = await this.formDefinitionService.validateDraft(key);
    if (problems.errors.length > 0) {
      throw new ConflictException('Blocked: the check found an error. Correct the draft and try again.');
    }

    const request = await this.configReleaseService.create({
      dataSourceKey: key,
      kind: ConfigReleaseKind.FormVersion,
      targetId: String(draft._id),
      changeNote: dto.changeNote,
      requestedBy: user.userId,
      requestedByName: user.fullName,
    });

    // There is no transaction: a save of the draft may have come between the two writes. The request is
    // taken back so that nothing waits for a draft that moved on.
    const updated = await this.formModel
      .findOneAndUpdate(
        { _id: draft._id, openDraftOf: key, state: { $in: EDITABLE_FORM_STATES } },
        {
          $set: {
            state: FormDefinitionState.Pending,
            changeNote: { de: dto.changeNote.de?.trim() || undefined, en: dto.changeNote.en?.trim() || undefined },
            updatedBy: user.userId,
          },
          $unset: { openDraftOf: 1 },
        },
        { new: true, lean: true },
      )
      .exec();
    if (!updated) {
      await this.configReleaseService.deleteById(String(request._id));
      throw new ConflictException('The draft changed in the meantime');
    }
    return this.toDto(updated);
  }

  /**
   * Admin's release. The number is the data source's highest so far plus one. The unique index on
   * `{dataSourceKey, version}` is the real guard: a second release that picked the same number is refused
   * by the database, not by the read above it.
   */
  async release(request: ConfigRelease, user: IRequestUser): Promise<number> {
    const key = request.dataSourceKey;
    const version = (await this.findNextVersions([key])).get(key);
    try {
      const released = await this.formModel
        .findOneAndUpdate(
          { _id: request.targetId, dataSourceKey: key, state: FormDefinitionState.Pending },
          { $set: { state: FormDefinitionState.Released, version, updatedBy: user.userId } },
          { new: true, lean: true },
        )
        .exec();
      if (!released) {
        throw new ConflictException('The form version of this request is not waiting for release');
      }
      return version;
    } catch (error) {
      if (error instanceof mongo.MongoServerError && error.code === 11000) {
        throw new ConflictException(`Version ${version} of ${key} was given out in the meantime. Try again.`);
      }
      throw error;
    }
  }

  /**
   * Admin's send-back. The document becomes editable again under the same id, so the DataSourceAdmin works on
   * the draft it asked to release. If a newer draft was started after the request, that one stays the open
   * draft and the sent-back document keeps its answers without being editable; Admin's reason reaches the
   * DataSourceAdmin through the request either way.
   */
  async sendBack(request: ConfigRelease): Promise<void> {
    const key = request.dataSourceKey;
    try {
      // A send-back always leaves Pending, so a document that changed nothing was never waiting. The request
      // has to fail then: the caller gives the claim back and it stays open, instead of being marked sent back
      // while no document becomes the open draft again.
      const sentBack = await this.formModel.updateOne(
        { _id: request.targetId, dataSourceKey: key, state: FormDefinitionState.Pending },
        { $set: { state: FormDefinitionState.SentBack, openDraftOf: key } },
      );
      if (!sentBack.modifiedCount) {
        throw new ConflictException('The form version of this request is not waiting for release');
      }
    } catch (error) {
      if (error instanceof mongo.MongoServerError && error.code === 11000) {
        const keptClosed = await this.formModel.updateOne(
          { _id: request.targetId, dataSourceKey: key, state: FormDefinitionState.Pending },
          { $set: { state: FormDefinitionState.SentBack } },
        );
        if (!keptClosed.modifiedCount) {
          throw new ConflictException('The form version of this request is not waiting for release');
        }
        this.logger.warn(`${key} started a new draft while version ${request.targetId} waited; it stays the open one`);
        return;
      }
      throw error;
    }
  }

  /** The form version a request points at, for Admin's review. */
  async findTarget(request: ConfigRelease): Promise<FormDefinitionGetDto | undefined> {
    const form = await this.formModel.findById(request.targetId).lean();
    return form ? this.toDto(form) : undefined;
  }

  /**
   * Which of these form documents are still there, for a whole page of release requests at once. An id that
   * is not an object id can name no document, so it is left out rather than asked for.
   */
  async findExistingTargets(targetIds: string[]): Promise<Set<string>> {
    const ids = [...new Set(targetIds)].filter((id) => isValidObjectId(id));
    if (ids.length === 0) {
      return new Set();
    }
    const forms = await this.formModel.find({ _id: { $in: ids } }, { _id: 1 }).lean();
    return new Set(forms.map((form) => String(form._id)));
  }

  /** The number the next release gives each data source: its highest version so far plus one. */
  async findNextVersions(keys: string[]): Promise<Map<string, number>> {
    const wanted = [...new Set(keys)];
    if (wanted.length === 0) {
      return new Map();
    }
    const rows = await this.formModel.aggregate<{ _id: string; version: number }>([
      { $match: { dataSourceKey: { $in: wanted }, version: { $type: 'number' } } },
      { $group: { _id: '$dataSourceKey', version: { $max: '$version' } } },
    ]);
    const highest = new Map(rows.map((row) => [row._id, row.version]));
    return new Map(wanted.map((key) => [key, (highest.get(key) ?? 0) + 1]));
  }

  private toDto(form: FormDefinition): FormDefinitionGetDto {
    return {
      _id: String(form._id),
      dataSourceKey: form.dataSourceKey,
      state: form.state,
      version: form.version,
      basedOnVersion: form.basedOnVersion,
      basicFields: form.basicFields ?? [],
      elements: form.elements ?? [],
      variables: form.variables ?? {},
      notes: guideBlocksDto(form.notes ?? []),
      statements: guideStatementsDto(form.statements ?? []),
      changeNote: form.changeNote,
      updatedAt: form.updatedAt,
    };
  }
}
