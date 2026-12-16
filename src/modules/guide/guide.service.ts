import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { v4 as uuidv4 } from 'uuid';
import {
  FinalCheckHandInDto,
  FinalCheckStatementDto,
  GuideBlockDto,
  GuideDraftGetDto,
  GuideDraftSaveDto,
  GuideProblemDto,
  GuideTextDto,
  GuideVersionGetDto,
} from './dto/guide.dto';
import {
  FinalCheckErrorCode,
  GUIDE_LIMITS,
  GuideBlockType,
  GuideProblemCode,
  GuideProblemLevel,
  GuideState,
} from './enum/guide.enum';
import { cleanFormattedText, cleanPlainText, visibleTextOf } from './formatted-text/clean-formatted-text';
import { TEXT_IMAGE_LIMITS } from './images/text-image.enum';
import { FinalCheckStatement, GuideBlock, GuideVersion, GuideVersionDocument } from './schema/guide-version.schema';

/** The statements a hand-in confirmed, as they were worded in the version shown on page 9. */
export interface IConfirmedFinalCheck {
  guideVersion: number;
  statements: FinalCheckStatement[];
}

const LANGUAGES = ['de', 'en'] as const;
const DUPLICATE_KEY = 11000;

const isDuplicateKey = (error: unknown): boolean => (error as { code?: number })?.code === DUPLICATE_KEY;

/** Which kind of text a block holds. */
const isFormattedBlock = (type: GuideBlockType) => type === GuideBlockType.Text || type === GuideBlockType.Note;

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
    const blocks = dto.blocks.map((block, index) => this.cleanBlock(block, index));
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
   * Checks the statements a researcher ticked on page 9 against the version released now (FDPG-6). Every statement
   * of that version must be ticked; a hand-in made while an older version was shown is refused with 409 so that the
   * researcher reads the new statements. A hand-in without any final check is refused with 400 while statements are
   * released. Returns what to store with the application, or `undefined` while nothing is released.
   */
  async confirmFinalCheck(handIn: FinalCheckHandInDto | undefined): Promise<IConfirmedFinalCheck | undefined> {
    const current = await this.findCurrent();
    if (current && !handIn) {
      throw new BadRequestException({
        code: FinalCheckErrorCode.StatementsNotConfirmed,
        message: 'Confirm every statement before you hand in the application.',
        missing: current.statements.map((statement) => statement.statementId),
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
    if (!current) {
      return undefined;
    }
    const confirmed = new Set(handIn?.confirmedStatementIds ?? []);
    const known = new Set(current.statements.map((statement) => statement.statementId));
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
      guideVersion: current.version,
      statements: current.statements.map(({ statementId, text }) => ({
        statementId,
        text: { de: text?.de, en: text?.en },
      })),
    };
  }

  /** The ids of the pictures the draft's blocks refer to, so the route can check them before the save. */
  static imageIdsOf(dto: Pick<GuideDraftSaveDto, 'blocks'>): string[] {
    return [
      ...new Set(
        dto.blocks
          .filter((block) => block.type === GuideBlockType.Image && block.imageId)
          .map((block) => block.imageId as string),
      ),
    ];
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

  private cleanBlock(block: GuideBlockDto, index: number): GuideBlock {
    if (block.type === GuideBlockType.Image) {
      const alt = this.cleanText(block.alt, false, index);
      this.checkLength(alt, false, TEXT_IMAGE_LIMITS.altText, `Block ${index + 1}`);
      return { type: block.type, ...(block.imageId ? { imageId: block.imageId } : {}), alt };
    }
    if (block.type === GuideBlockType.List) {
      const items = (block.items ?? []).map((item) => this.cleanText(item, false, index));
      return { type: block.type, items: items.length ? items : [{}] };
    }
    return { type: block.type, text: this.cleanText(block.text, isFormattedBlock(block.type), index) };
  }

  private cleanText(text: GuideTextDto | undefined, formatted: boolean, index: number) {
    const limit = formatted ? GUIDE_LIMITS.formattedText : GUIDE_LIMITS.plainText;
    const cleaned = Object.fromEntries(
      LANGUAGES.map((language) => {
        const value = formatted ? cleanFormattedText(text?.[language]) : cleanPlainText(text?.[language]);
        return [language, value];
      }),
    ) as GuideTextDto;
    this.checkLength(cleaned, formatted, limit, `Block ${index + 1}`);
    return cleaned;
  }

  private checkLength(text: GuideTextDto, formatted: boolean, limit: number, where: string) {
    for (const language of LANGUAGES) {
      const length = formatted ? visibleTextOf(text[language]).length : (text[language] ?? '').length;
      if (length > limit) {
        throw new BadRequestException(`${where}: the ${language} text is longer than ${limit} characters`);
      }
    }
  }

  /** Keeps known statement ids, generates new ones and refuses an id that is unknown or used twice. */
  private async cleanStatements(statements: GuideDraftSaveDto['statements']): Promise<FinalCheckStatement[]> {
    const knownIds = new Set<string>(await this.guideVersionModel.distinct('statements.statementId').exec());
    const seen = new Set<string>();
    return statements.map((statement, index) => {
      const where = `Statement ${index + 1}`;
      if (statement.statementId && !knownIds.has(statement.statementId)) {
        throw new BadRequestException(`${where}: unknown statement id`);
      }
      if (statement.statementId && seen.has(statement.statementId)) {
        throw new BadRequestException(`${where}: statement id used twice`);
      }
      const statementId = statement.statementId ?? uuidv4();
      seen.add(statementId);
      const text = Object.fromEntries(
        LANGUAGES.map((language) => [language, cleanFormattedText(statement.text?.[language])]),
      ) as GuideTextDto;
      this.checkLength(text, true, GUIDE_LIMITS.statementText, where);
      return { statementId, text };
    });
  }

  /** What blocks the release (errors) and what does not (warnings), errors first. */
  problemsOf(version: Pick<GuideVersion, 'blocks' | 'statements'>): GuideProblemDto[] {
    const problems: GuideProblemDto[] = [];
    // A missing language is a warning in the guide, where the other language stands in. In a statement it is an
    // error: researchers confirm the statement, so they must read it in their own language (decision 10).
    const checkText = (
      text: GuideTextDto | undefined,
      place: Partial<GuideProblemDto>,
      emptyCode: GuideProblemCode,
      missingLanguageLevel: GuideProblemLevel,
    ) => {
      const present = LANGUAGES.filter((language) => !!text?.[language]);
      if (!present.length) {
        problems.push({ level: GuideProblemLevel.Error, code: emptyCode, ...place });
        return;
      }
      LANGUAGES.filter((language) => !present.includes(language)).forEach((language) =>
        problems.push({ level: missingLanguageLevel, code: GuideProblemCode.MissingLanguage, ...place, language }),
      );
    };

    if (!version.blocks.length && !version.statements.length) {
      problems.push({ level: GuideProblemLevel.Error, code: GuideProblemCode.NothingToRelease });
    }
    version.blocks.forEach((block, index) => {
      if (block.type === GuideBlockType.Image) {
        // A picture needs its alternative text in both languages (FDPG-6, agreed with TMF), so it blocks the release.
        if (!block.imageId) {
          problems.push({ level: GuideProblemLevel.Error, code: GuideProblemCode.EmptyBlock, block: index + 1 });
        }
        LANGUAGES.filter((language) => !block.alt?.[language]).forEach((language) =>
          problems.push({
            level: GuideProblemLevel.Error,
            code: GuideProblemCode.MissingAltText,
            block: index + 1,
            language,
          }),
        );
        return;
      }
      if (block.type === GuideBlockType.List) {
        (block.items ?? []).forEach((item, itemIndex) =>
          checkText(
            item,
            { block: index + 1, item: itemIndex + 1 },
            GuideProblemCode.EmptyBlock,
            GuideProblemLevel.Warning,
          ),
        );
      } else {
        checkText(block.text, { block: index + 1 }, GuideProblemCode.EmptyBlock, GuideProblemLevel.Warning);
      }
    });
    version.statements.forEach((statement, index) =>
      checkText(statement.text, { statement: index + 1 }, GuideProblemCode.EmptyStatement, GuideProblemLevel.Error),
    );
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
      blocks: version.blocks.map((block) => {
        if (block.type === GuideBlockType.Image) {
          return { type: block.type, imageId: block.imageId ?? undefined, alt: this.textDto(block.alt) };
        }
        return {
          type: block.type,
          ...(block.type === GuideBlockType.List
            ? { items: (block.items ?? []).map((item) => this.textDto(item)) }
            : { text: this.textDto(block.text) }),
        };
      }),
      statements: version.statements.map(
        (statement): FinalCheckStatementDto => ({
          statementId: statement.statementId,
          text: this.textDto(statement.text),
        }),
      ),
      updatedAt: version.updatedAt,
      releasedAt: version.releasedAt,
    };
  }

  private toDraftDto(draft: GuideVersion): GuideDraftGetDto {
    return { ...this.toDto(draft), problems: this.problemsOf(draft) };
  }

  private textDto(text: GuideTextDto | undefined): GuideTextDto {
    return { de: text?.de ?? undefined, en: text?.en ?? undefined };
  }
}
