import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import {
  FinalCheckHandInDto,
  FinalCheckStatementDto,
  GuideDraftGetDto,
  GuideDraftSaveDto,
  GuideProblemDto,
  GuideVersionGetDto,
} from './dto/guide.dto';
import { FinalCheckErrorCode, GuideBlockType, GuideProblemCode, GuideProblemLevel, GuideState } from './enum/guide.enum';
import {
  cleanGuideBlock,
  cleanStatementList,
  guideBlocksDto,
  guideContentProblems,
  guideStatementsDto,
  imageIdsOfBlocks,
} from './guide-content.util';
import { FinalCheckStatement, GuideVersion, GuideVersionDocument } from './schema/guide-version.schema';

/** One chosen data source's statements on page 9, from the form version the application holds (FDPG-6). */
export interface IDataSourceStatements {
  key: string;
  formVersion: number;
  statements: FinalCheckStatement[];
}

/** The statements a hand-in confirmed, as they were worded in the versions shown on page 9. */
export interface IConfirmedFinalCheck {
  /** The released shared guide version; empty while none is released. */
  guideVersion?: number;
  /** The shared statements. */
  statements: FinalCheckStatement[];
  /** The statements of each chosen data source that has some. */
  dataSources: IDataSourceStatements[];
}

const copyStatements = (statements: readonly FinalCheckStatement[]): FinalCheckStatement[] =>
  statements.map(({ statementId, text }) => ({ statementId, text: { de: text?.de, en: text?.en } }));

const DUPLICATE_KEY = 11000;

const isDuplicateKey = (error: unknown): boolean => (error as { code?: number })?.code === DUPLICATE_KEY;

/**
 * The shared guide page (page 2) and final-check statements (page 9), kept by Admin (FDPG-6). Admin edits one
 * draft and releases it as the next version; researchers read the newest released version. Formatted text is cleaned
 * before it is stored. There are no transactions (the local MongoDB has no replica set): each write is one
 * single-document operation, and the database's unique indexes refuse a second draft or a version number twice.
 */
@Injectable()
export class GuideService {
  constructor(
    @InjectModel(GuideVersion.name)
    private readonly guideVersionModel: Model<GuideVersionDocument>,
  ) {}

  /** The newest released version, as researchers see it (404 while none is released). */
  async getCurrent(): Promise<GuideVersionGetDto> {
    const current = await this.findCurrent();
    if (!current) {
      throw new NotFoundException('No guide page and statements have been released yet');
    }
    return this.toDto(current);
  }

  /** Admin's draft with its problems (404 while there is none). */
  async getDraft(): Promise<GuideDraftGetDto> {
    const draft = await this.findDraft();
    if (!draft) {
      throw new NotFoundException('There is no draft');
    }
    return this.toDraftDto(draft);
  }

  /** Creates the draft or replaces its content. New statements get their id. */
  async saveDraft(dto: GuideDraftSaveDto, user: Pick<IRequestUser, 'userId'>): Promise<GuideDraftGetDto> {
    const blocks = dto.blocks.map((block, index) => cleanGuideBlock(block, index));
    const statements = await this.cleanStatements(dto.statements);
    const current = await this.findCurrent();

    const save = () =>
      this.guideVersionModel
        .findOneAndUpdate(
          { state: GuideState.Draft },
          {
            $set: { blocks, statements, updatedBy: user.userId },
            ...(current ? { $setOnInsert: { basedOnVersion: current.version } } : {}),
          },
          { upsert: true, new: true },
        )
        .lean<GuideVersion>()
        .exec();

    let draft: GuideVersion;
    try {
      draft = await save();
    } catch (error) {
      // Two first saves at once: the unique index let one create the draft; the other now updates it.
      if (!isDuplicateKey(error)) {
        throw error;
      }
      draft = await save();
    }
    return this.toDraftDto(draft);
  }

  /** "Discard draft". */
  async discardDraft(): Promise<void> {
    const { deletedCount } = await this.guideVersionModel.deleteOne({ state: GuideState.Draft }).exec();
    if (!deletedCount) {
      throw new NotFoundException('There is no draft');
    }
  }

  /**
   * "Release": the draft becomes the next version. New applications show it at once, drafts on their next visit;
   * handed-in applications keep the statements their researcher confirmed (stored on the application).
   */
  async deployDraft(user: Pick<IRequestUser, 'userId'>): Promise<GuideVersionGetDto> {
    const draft = await this.findDraft();
    if (!draft) {
      throw new NotFoundException('There is no draft');
    }
    const errors = this.problemsOf(draft).filter((problem) => problem.level === GuideProblemLevel.Error);
    if (errors.length) {
      throw new BadRequestException({ message: 'Fix the problems before the release', problems: errors });
    }
    const current = await this.findCurrent();
    const version = (current?.version ?? 0) + 1;

    let released: GuideVersion | null;
    try {
      // Only the content that was checked: a save in between changes updatedAt and the release is refused.
      released = await this.guideVersionModel
        .findOneAndUpdate(
          { _id: draft._id, state: GuideState.Draft, updatedAt: draft.updatedAt },
          { $set: { state: GuideState.Released, version, releasedBy: user.userId, releasedAt: new Date() } },
          { new: true },
        )
        .lean<GuideVersion>()
        .exec();
    } catch (error) {
      if (isDuplicateKey(error)) {
        throw new ConflictException(`Version ${version} was released at the same time`);
      }
      throw error;
    }
    if (!released) {
      throw new ConflictException('The draft changed while it was being released; check it and release again');
    }
    return this.toDto(released);
  }

  /**
   * Checks the statements a researcher ticked on page 9 (FDPG-6): the shared ones of the guide version released now,
   * and those of each chosen data source, from the form version the application holds. Every statement must be ticked;
   * a hand-in made while an older shared version was shown is refused with 409 so that the researcher reads the new
   * statements. A hand-in without any final check is refused with 400 while there are statements to confirm. Returns
   * what to store with the application, or `undefined` while there is nothing to confirm.
   */
  async confirmFinalCheck(
    handIn: FinalCheckHandInDto | undefined,
    dataSources: readonly IDataSourceStatements[] = [],
  ): Promise<IConfirmedFinalCheck | undefined> {
    const current = await this.findCurrent();
    const withStatements = dataSources.filter((dataSource) => dataSource.statements.length > 0);
    const required = [
      ...(current?.statements ?? []),
      ...withStatements.flatMap((dataSource) => dataSource.statements),
    ].map((statement) => statement.statementId);
    if (!handIn && (current || withStatements.length)) {
      throw new BadRequestException({
        code: FinalCheckErrorCode.StatementsNotConfirmed,
        message: 'Confirm every statement before you hand in the application.',
        missing: required,
        unknown: [],
      });
    }
    if ((handIn?.guideVersion ?? undefined) !== (current?.version ?? undefined)) {
      throw new ConflictException({
        code: FinalCheckErrorCode.StatementsChanged,
        message: 'The final-check statements have changed. Read and confirm them again.',
        guideVersion: current?.version,
      });
    }
    if (!current && !withStatements.length) {
      return undefined;
    }
    const confirmed = new Set(handIn?.confirmedStatementIds ?? []);
    const known = new Set(required);
    const missing = [...known].filter((id) => !confirmed.has(id));
    const unknown = [...confirmed].filter((id) => !known.has(id));
    if (missing.length || unknown.length) {
      throw new BadRequestException({
        code: FinalCheckErrorCode.StatementsNotConfirmed,
        message: 'Confirm every statement before you hand in the application.',
        missing,
        unknown,
      });
    }
    return {
      guideVersion: current?.version,
      statements: copyStatements(current?.statements ?? []),
      dataSources: withStatements.map((dataSource) => ({
        key: dataSource.key,
        formVersion: dataSource.formVersion,
        statements: copyStatements(dataSource.statements),
      })),
    };
  }

  /** The ids of the pictures the draft's blocks refer to, so the route can check them before the save. */
  static imageIdsOf(dto: Pick<GuideDraftSaveDto, 'blocks'>): string[] {
    return imageIdsOfBlocks(dto.blocks);
  }

  /** Whether the newest released version shows this picture: then every role that reads the guide may see it. */
  async isImageReleased(imageId: string): Promise<boolean> {
    const current = await this.findCurrent();
    return !!current?.blocks.some((block) => block.type === GuideBlockType.Image && block.imageId === imageId);
  }

  private findCurrent(): Promise<GuideVersion | null> {
    return this.guideVersionModel
      .findOne({ state: GuideState.Released })
      .sort({ version: -1 })
      .lean<GuideVersion>()
      .exec();
  }

  private findDraft(): Promise<GuideVersion | null> {
    return this.guideVersionModel.findOne({ state: GuideState.Draft }).lean<GuideVersion>().exec();
  }

  /** Keeps known statement ids, generates new ones and refuses an id that is unknown or used twice. */
  private async cleanStatements(statements: GuideDraftSaveDto['statements']): Promise<FinalCheckStatement[]> {
    const knownIds = new Set<string>(await this.guideVersionModel.distinct('statements.statementId').exec());
    return cleanStatementList(statements, knownIds);
  }

  /** What blocks the release (errors) and what does not (warnings), errors first. */
  problemsOf(version: Pick<GuideVersion, 'blocks' | 'statements'>): GuideProblemDto[] {
    const problems: GuideProblemDto[] = [];
    if (!version.blocks.length && !version.statements.length) {
      problems.push({ level: GuideProblemLevel.Error, code: GuideProblemCode.NothingToRelease });
    }
    problems.push(...guideContentProblems(version.blocks, version.statements));
    return [
      ...problems.filter((problem) => problem.level === GuideProblemLevel.Error),
      ...problems.filter((problem) => problem.level === GuideProblemLevel.Warning),
    ];
  }

  private toDto(version: GuideVersion): GuideVersionGetDto {
    return {
      state: version.state,
      version: version.version,
      basedOnVersion: version.basedOnVersion,
      blocks: guideBlocksDto(version.blocks),
      statements: guideStatementsDto(version.statements) as FinalCheckStatementDto[],
      updatedAt: version.updatedAt,
      releasedAt: version.releasedAt,
    };
  }

  private toDraftDto(draft: GuideVersion): GuideDraftGetDto {
    return { ...this.toDto(draft), problems: this.problemsOf(draft) };
  }
}
