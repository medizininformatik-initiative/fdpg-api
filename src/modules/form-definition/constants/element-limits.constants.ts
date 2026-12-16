import { FormElementType } from '../enum/form-definition.enum';

/**
 * Limits of the core element types (FDPG-10, FDPG-23). Answers are checked against them on the server (NF-A18).
 */

/** The answer limit a DataSourceAdmin may set on a text question, and the default when none is set. */
export interface ITextLimit {
  min: number;
  max: number;
  default: number;
}

/**
 * Short text: one line. Up to 500 characters, the same as the "Other, please specify" box
 * (our assumption; FDPG-10 names no limit for it).
 * Long text: 5,000 to 10,000 characters, 10,000 by default (FDPG-23, W-4 decision 14). MII's limits do not change.
 */
export const TEXT_LIMITS: Readonly<Partial<Record<FormElementType, ITextLimit>>> = {
  [FormElementType.ShortText]: { min: 1, max: 500, default: 500 },
  [FormElementType.LongText]: { min: 5000, max: 10000, default: 10000 },
};

/** The text types: they take an answer limit and an example text. */
export const TEXT_ELEMENT_TYPES: readonly FormElementType[] = [FormElementType.ShortText, FormElementType.LongText];

/** Example text per language, shown in full in a permanent box under the field (FDPG-23). */
export const EXAMPLE_MAX_LENGTH = 5000;

/** The text box of an "Other, please specify" option (confirmed by TMF in writing, 21 October 2026). */
export const SPECIFY_MAX_LENGTH = 500;

/** A choice question needs at least this many options. */
export const MIN_CHOICE_OPTIONS = 2;

/** The answer key of the "please specify" text that belongs to a choice question. */
export const specifyAnswerKey = (fieldId: string): string => `${fieldId}.specify`;

/**
 * A list with suggestions (FDPG-10): each entry is one line of up to 500 characters, like a short text, and a list
 * holds at most 50 entries (our assumption; FDPG-10 names no limit).
 */
export const SUGGESTION_MAX_LENGTH = 500;
export const SUGGEST_LIST_MAX_ENTRIES = 50;
