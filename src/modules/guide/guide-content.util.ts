import { BadRequestException } from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import { FinalCheckStatementSaveDto, GuideBlockDto, GuideProblemDto, GuideTextDto } from './dto/guide.dto';
import { GUIDE_LIMITS, GuideBlockType, GuideProblemCode, GuideProblemLevel } from './enum/guide.enum';
import { cleanFormattedText, cleanPlainText, visibleTextOf } from './formatted-text/clean-formatted-text';
import { TEXT_IMAGE_LIMITS } from './images/text-image.enum';
import { FinalCheckStatement, GuideBlock } from './schema/guide-version.schema';

/**
 * The blocks and statements of the shared guide (Admin, FDPG-6) and of each data source's notes (page 2) and
 * statements (page 9), kept in its form editor (FDPG-6). Both are cleaned and checked the same way.
 */

export const GUIDE_LANGUAGES = ['de', 'en'] as const;

/** Which kind of text a block holds. */
const isFormattedBlock = (type: GuideBlockType) => type === GuideBlockType.Text || type === GuideBlockType.Note;

/** Refuses (400) a text longer than the limit, counted as visible text for formatted text. */
export const checkGuideTextLength = (text: GuideTextDto, formatted: boolean, limit: number, where: string): void => {
  for (const language of GUIDE_LANGUAGES) {
    const length = formatted ? visibleTextOf(text[language]).length : (text[language] ?? '').length;
    if (length > limit) {
      throw new BadRequestException(`${where}: the ${language} text is longer than ${limit} characters`);
    }
  }
};

const cleanText = (text: GuideTextDto | undefined, formatted: boolean, index: number): GuideTextDto => {
  const limit = formatted ? GUIDE_LIMITS.formattedText : GUIDE_LIMITS.plainText;
  const cleaned = Object.fromEntries(
    GUIDE_LANGUAGES.map((language) => {
      const value = formatted ? cleanFormattedText(text?.[language]) : cleanPlainText(text?.[language]);
      return [language, value];
    }),
  ) as GuideTextDto;
  checkGuideTextLength(cleaned, formatted, limit, `Block ${index + 1}`);
  return cleaned;
};

/** One block as it is stored: only the fields of its type, formatted text cleaned. */
export const cleanGuideBlock = (block: GuideBlockDto, index: number): GuideBlock => {
  if (block.type === GuideBlockType.Image) {
    const alt = cleanText(block.alt, false, index);
    checkGuideTextLength(alt, false, TEXT_IMAGE_LIMITS.altText, `Block ${index + 1}`);
    return { type: block.type, ...(block.imageId ? { imageId: block.imageId } : {}), alt };
  }
  if (block.type === GuideBlockType.List) {
    const items = (block.items ?? []).map((item) => cleanText(item, false, index));
    return { type: block.type, items: items.length ? items : [{}] };
  }
  return { type: block.type, text: cleanText(block.text, isFormattedBlock(block.type), index) };
};

/** The ids of the pictures the blocks refer to, so the route can check them before the save. */
export const imageIdsOfBlocks = (blocks: Pick<GuideBlockDto, 'type' | 'imageId'>[]): string[] => [
  ...new Set(
    blocks.filter((block) => block.type === GuideBlockType.Image && block.imageId).map((block) => block.imageId!),
  ),
];

/**
 * Keeps known statement ids, generates new ones and refuses (400) an id that is unknown or used twice.
 * `knownIds` are the ids the same owner gave out before: the shared guide's, or one data source's.
 */
export const cleanStatementList = (
  statements: FinalCheckStatementSaveDto[],
  knownIds: ReadonlySet<string>,
): FinalCheckStatement[] => {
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
      GUIDE_LANGUAGES.map((language) => [language, cleanFormattedText(statement.text?.[language])]),
    ) as GuideTextDto;
    checkGuideTextLength(text, true, GUIDE_LIMITS.statementText, where);
    return { statementId, text };
  });
};

/**
 * What blocks a release (errors) and what does not (warnings), in the order found. "Nothing to release" is the
 * caller's: the shared guide needs some content, a data source's notes and statements are optional.
 */
export const guideContentProblems = (
  blocks: readonly GuideBlock[],
  statements: readonly FinalCheckStatement[],
): GuideProblemDto[] => {
  const problems: GuideProblemDto[] = [];
  // A missing language is a warning in the guide, where the other language stands in. In a statement it is an
  // error: researchers confirm the statement, so they must read it in their own language (decision 10).
  const checkText = (
    text: GuideTextDto | undefined,
    place: Partial<GuideProblemDto>,
    emptyCode: GuideProblemCode,
    missingLanguageLevel: GuideProblemLevel,
  ) => {
    const present = GUIDE_LANGUAGES.filter((language) => !!text?.[language]);
    if (!present.length) {
      problems.push({ level: GuideProblemLevel.Error, code: emptyCode, ...place });
      return;
    }
    GUIDE_LANGUAGES.filter((language) => !present.includes(language)).forEach((language) =>
      problems.push({ level: missingLanguageLevel, code: GuideProblemCode.MissingLanguage, ...place, language }),
    );
  };

  blocks.forEach((block, index) => {
    if (block.type === GuideBlockType.Image) {
      // A picture needs its alternative text in both languages (FDPG-6, agreed with TMF), so it blocks the release.
      if (!block.imageId) {
        problems.push({ level: GuideProblemLevel.Error, code: GuideProblemCode.EmptyBlock, block: index + 1 });
      }
      GUIDE_LANGUAGES.filter((language) => !block.alt?.[language]).forEach((language) =>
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
  statements.forEach((statement, index) =>
    checkText(statement.text, { statement: index + 1 }, GuideProblemCode.EmptyStatement, GuideProblemLevel.Error),
  );
  return problems;
};

/** A stored text as the API returns it: both languages, `undefined` for a missing one. */
export const guideTextDto = (text: GuideTextDto | undefined): GuideTextDto => ({
  de: text?.de ?? undefined,
  en: text?.en ?? undefined,
});

/** Stored blocks as the API returns them. */
export const guideBlocksDto = (blocks: readonly GuideBlock[]): GuideBlockDto[] =>
  blocks.map((block) => {
    if (block.type === GuideBlockType.Image) {
      return { type: block.type, imageId: block.imageId ?? undefined, alt: guideTextDto(block.alt) };
    }
    return {
      type: block.type,
      ...(block.type === GuideBlockType.List
        ? { items: (block.items ?? []).map((item) => guideTextDto(item)) }
        : { text: guideTextDto(block.text) }),
    };
  });

/** Stored statements as the API returns them. */
export const guideStatementsDto = (statements: readonly FinalCheckStatement[]) =>
  statements.map((statement) => ({ statementId: statement.statementId, text: guideTextDto(statement.text) }));
