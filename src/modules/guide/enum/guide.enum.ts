/** Where a version of the guide page and the final-check statements stands (FDPG-6). */
export enum GuideState {
  /** Admin's working copy. At most one at a time. */
  Draft = 'DRAFT',
  /** Published with its version number; never changes again. */
  Released = 'RELEASED',
}

/** The kinds of block on the guide page, as in the prototype's `/admin/guide`. */
export enum GuideBlockType {
  /** Plain text, shown as a heading. */
  Heading = 'HEADING',
  /** Formatted text. */
  Text = 'TEXT',
  /** A bulleted list; each item is plain text. */
  List = 'LIST',
  /** Formatted text, shown as an important note. */
  Note = 'NOTE',
  /** An uploaded picture (PNG, JPEG or SVG) with its alternative text in German and English. */
  Image = 'IMAGE',
}

/** What "Release" checks. Errors block the release; warnings do not. */
export enum GuideProblemCode {
  /** Neither the guide nor the statements hold anything. */
  NothingToRelease = 'NOTHING_TO_RELEASE',
  /** A block, or one item of a list, has no text in either language. */
  EmptyBlock = 'EMPTY_BLOCK',
  /** A statement has no text in either language. */
  EmptyStatement = 'EMPTY_STATEMENT',
  /** A block or statement has its text in one language only (warning). */
  MissingLanguage = 'MISSING_LANGUAGE',
  /** A picture lacks its alternative text in German or English (error: a screen reader has nothing to read). */
  MissingAltText = 'MISSING_ALT_TEXT',
}

export enum GuideProblemLevel {
  Error = 'ERROR',
  Warning = 'WARNING',
}

/** Why a hand-in on page 9 is refused (FDPG-6). */
export enum FinalCheckErrorCode {
  /** Admin released another version of the statements since page 9 was opened (409). */
  StatementsChanged = 'FINAL_CHECK_STATEMENTS_CHANGED',
  /** Not every statement of the current version is ticked (400). */
  StatementsNotConfirmed = 'FINAL_CHECK_STATEMENTS_NOT_CONFIRMED',
  /** An application to a configured data source is handed in through another route (400). */
  HandInOnPageNine = 'FINAL_CHECK_HAND_IN_ON_PAGE_9',
}

/** Limits of the editor, checked on the server. */
export const GUIDE_LIMITS = {
  blocks: 100,
  listItems: 50,
  statements: 50,
  /** Characters of a heading or a list item. */
  plainText: 1000,
  /** Characters of visible text in a formatted text block or note. */
  formattedText: 10000,
  /** Characters of visible text in a statement (prototype: 1,000). */
  statementText: 1000,
  /** Characters of the stored HTML of one formatted text, markup included. */
  formattedHtml: 40000,
} as const;
