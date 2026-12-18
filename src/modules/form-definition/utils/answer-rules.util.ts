import {
  SPECIFY_MAX_LENGTH,
  specifyAnswerKey,
  SUGGEST_LIST_MAX_ENTRIES,
  SUGGESTION_MAX_LENGTH,
  TEXT_LIMITS,
} from '../constants/element-limits.constants';
import { FormElementDto, FormProblemDto } from '../dto/form-definition.dto';
import { FormElementType, isAnswerableType, ShortTextFormat } from '../enum/form-definition.enum';
import { isElementVisible } from './condition-rules.util';

/**
 * Problem codes of the answer check (FDPG-10, NF-A18). `fieldId` names the question.
 * The web app shows them through the text key `proposal.answerProblem_<code>`.
 */
export enum AnswerProblemCode {
  /** The answer names a field the form version does not ask. */
  UnknownField = 'ANSWER_UNKNOWN_FIELD',
  /**
   * The value does not fit the question's type (text, option id, list of option ids, date, list of texts, date
   * range).
   */
  WrongType = 'ANSWER_WRONG_TYPE',
  /** The text is longer than `params.limit` characters. */
  TooLong = 'ANSWER_TOO_LONG',
  /** An option id the question does not have, or the same option twice. */
  UnknownOption = 'ANSWER_UNKNOWN_OPTION',
  /** Not a calendar date in the form `YYYY-MM-DD`. */
  InvalidDate = 'ANSWER_INVALID_DATE',
  /**
   * A required question has no answer, or an "Other, please specify" option is chosen without its text.
   * Checked only when the application is handed in.
   */
  Required = 'ANSWER_REQUIRED',
  /** A "please specify" text without its option chosen. */
  SpecifyNotAllowed = 'ANSWER_SPECIFY_NOT_ALLOWED',
  /** A list with suggestions holds more than `params.limit` entries (FDPG-10). */
  TooMany = 'ANSWER_TOO_MANY',
  /**
   * A short text does not have its format, `params.format` (FDPG-10). Checked only at hand-in, so a saved
   * application may hold a text still being typed.
   */
  InvalidFormat = 'ANSWER_INVALID_FORMAT',
  /** A date range ends before it starts (FDPG-10). Checked only at hand-in, like the format. */
  RangeOrder = 'ANSWER_RANGE_ORDER',
}

/**
 * The answers of one configured data source's part, by field id. Text: a string. Single choice and dropdown:
 * the option id. Multiple choice: a list of option ids. Date: `YYYY-MM-DD`. List with suggestions: a list of
 * texts. Date range: `{ from, to }`, each `YYYY-MM-DD`. The text of an "Other, please specify" option goes under
 * `<fieldId>.specify`.
 */
export type ConfiguredAnswers = Record<string, unknown>;

export interface IAnswerCheckOptions {
  /**
   * Hand-in: every required question must be answered, and a chosen "Other, please specify" needs its text, also
   * in an optional question. A saved, unfinished application may leave them empty.
   */
  requireComplete?: boolean;
  /**
   * Hand-in only: the application as it will be stored, so the basic fields the data source made required are
   * checked in today's storage too (FDPG-7).
   */
  application?: unknown;
  /**
   * A duplicate only: it takes the newest form version, so answers of its original that this version no longer
   * takes are left out instead of refusing the copy.
   */
  dropUnfit?: boolean;
}

type AnsweredElement = Pick<
  FormElementDto,
  'fieldId' | 'type' | 'required' | 'options' | 'maxLength' | 'retired' | 'condition' | 'format'
>;

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Empty: nothing, blank text, an empty list, or a date range with neither date. */
const isEmpty = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0) ||
  (isPlainObject(value) && Object.values(value).every(isEmpty));

/** The format checks of a short text (FDPG-10). Deliberately lenient: they catch typing mistakes, not every rule. */
const FORMAT_PATTERNS: Readonly<Record<ShortTextFormat, RegExp>> = {
  [ShortTextFormat.Email]: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  // A whole or decimal number, with a point or a comma (German writing), optionally signed.
  [ShortTextFormat.Number]: /^[+-]?\d+([.,]\d+)?$/,
  // A web address: http:// or https://, a host name with at least one dot, then any path.
  [ShortTextFormat.Url]: /^https?:\/\/[^\s/?#.]+(\.[^\s/?#.]+)+([/?#]\S*)?$/i,
};

/** Whether a short text has its format; a text without a format always fits. */
export const fitsFormat = (format: ShortTextFormat | undefined, value: string): boolean =>
  !format || !FORMAT_PATTERNS[format] || FORMAT_PATTERNS[format].test(value.trim());

const isCalendarDate = (value: string): boolean => {
  const match = DATE_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

/** The option ids an answer chose, or undefined when the value is not a choice answer of this type. */
const chosenOptionIds = (element: AnsweredElement, value: unknown): string[] | undefined => {
  if (element.type === FormElementType.MultipleChoice) {
    return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : undefined;
  }
  return typeof value === 'string' ? [value] : undefined;
};

/**
 * Checks one configured data source's answers against its form version on the server (NF-A18), not only in
 * the browser. Retired questions are not asked, so an answer to one is an unknown field: it would otherwise be
 * stored with no type or length check. A duplicate drops such answers (`withoutUnfitAnswers`). A follow-up
 * question (FDPG-11) is required only while it is visible.
 *
 * @returns one problem per wrong answer; an empty list when the answers fit
 */
export const checkAnswers = (
  elements: AnsweredElement[] = [],
  answers: ConfiguredAnswers = {},
  { requireComplete = false }: IAnswerCheckOptions = {},
): FormProblemDto[] => {
  const problems: FormProblemDto[] = [];
  // Headings and information texts take no answer (FDPG-12): an answer to one is an unknown field.
  const answerable = elements.filter((element) => isAnswerableType(element.type));
  const asked = answerable.filter((element) => !element.retired);
  // Visibility looks at every answerable question, as the wizard does; only the asked ones take answers.
  const byFieldId = new Map(answerable.map((element) => [element.fieldId, element]));
  const askedKeys = new Set(asked.flatMap((element) => [element.fieldId, specifyAnswerKey(element.fieldId)]));

  for (const key of Object.keys(answers)) {
    if (!askedKeys.has(key)) {
      problems.push({ code: AnswerProblemCode.UnknownField, fieldId: key });
    }
  }

  for (const element of asked) {
    const { fieldId } = element;
    const value = answers[fieldId];

    if (isEmpty(value)) {
      if (requireComplete && element.required && isElementVisible(element, byFieldId, answers)) {
        problems.push({ code: AnswerProblemCode.Required, fieldId });
      }
    } else {
      const valueProblems = checkValue(element, value);
      problems.push(...valueProblems);
      if (requireComplete && valueProblems.length === 0) {
        problems.push(...checkComplete(element, value));
      }
    }

    const specifyText = answers[specifyAnswerKey(fieldId)];
    if (!isEmpty(specifyText)) {
      problems.push(...checkSpecify(element, value, specifyText));
    } else if (requireComplete && isSpecifyChosen(element, value) && isElementVisible(element, byFieldId, answers)) {
      problems.push({ code: AnswerProblemCode.Required, fieldId });
    }
  }

  return problems;
};

/**
 * The answers without those the form does not take, for example an option a newer version no longer has. A
 * question loses its whole answer, so the researcher answers it again; a "please specify" text alone goes when
 * only that does not fit.
 */
export const withoutUnfitAnswers = (
  elements: AnsweredElement[] = [],
  answers: ConfiguredAnswers = {},
): ConfiguredAnswers => {
  const kept = { ...answers };
  for (const { code, fieldId } of checkAnswers(elements, answers)) {
    if (code !== AnswerProblemCode.SpecifyNotAllowed) {
      delete kept[fieldId];
    }
    delete kept[specifyAnswerKey(fieldId)];
  }
  return kept;
};

const checkValue = (element: AnsweredElement, value: unknown): FormProblemDto[] => {
  const { fieldId } = element;
  switch (element.type) {
    case FormElementType.ShortText:
    case FormElementType.LongText: {
      if (typeof value !== 'string') {
        return [{ code: AnswerProblemCode.WrongType, fieldId }];
      }
      const limit = element.maxLength ?? TEXT_LIMITS[element.type].default;
      return value.length > limit ? [{ code: AnswerProblemCode.TooLong, fieldId, params: { limit } }] : [];
    }
    case FormElementType.Date:
      if (typeof value !== 'string') {
        return [{ code: AnswerProblemCode.WrongType, fieldId }];
      }
      return isCalendarDate(value) ? [] : [{ code: AnswerProblemCode.InvalidDate, fieldId }];
    case FormElementType.DateRange: {
      if (!isPlainObject(value) || Object.keys(value).some((key) => key !== 'from' && key !== 'to')) {
        return [{ code: AnswerProblemCode.WrongType, fieldId }];
      }
      const dates = [value.from, value.to].filter((date) => !isEmpty(date));
      if (dates.some((date) => typeof date !== 'string')) {
        return [{ code: AnswerProblemCode.WrongType, fieldId }];
      }
      return dates.every((date) => isCalendarDate(date as string))
        ? []
        : [{ code: AnswerProblemCode.InvalidDate, fieldId }];
    }
    case FormElementType.SuggestList: {
      if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string' || entry.trim() === '')) {
        return [{ code: AnswerProblemCode.WrongType, fieldId }];
      }
      if (value.length > SUGGEST_LIST_MAX_ENTRIES) {
        return [{ code: AnswerProblemCode.TooMany, fieldId, params: { limit: SUGGEST_LIST_MAX_ENTRIES } }];
      }
      return value.some((entry: string) => entry.length > SUGGESTION_MAX_LENGTH)
        ? [{ code: AnswerProblemCode.TooLong, fieldId, params: { limit: SUGGESTION_MAX_LENGTH } }]
        : [];
    }
    case FormElementType.SingleChoice:
    case FormElementType.Dropdown:
    case FormElementType.MultipleChoice: {
      const chosen = chosenOptionIds(element, value);
      if (!chosen) {
        return [{ code: AnswerProblemCode.WrongType, fieldId }];
      }
      const optionIds = new Set((element.options ?? []).map((option) => option.optionId));
      const unknown = chosen.some((optionId) => !optionIds.has(optionId)) || new Set(chosen).size !== chosen.length;
      return unknown ? [{ code: AnswerProblemCode.UnknownOption, fieldId }] : [];
    }
    default:
      return [{ code: AnswerProblemCode.WrongType, fieldId }];
  }
};

/**
 * The hand-in checks of an answer that fits its type (FDPG-10): a date range needs both dates, in order; a short text
 * its format. A saved application may hold either half-done.
 */
const checkComplete = (element: AnsweredElement, value: unknown): FormProblemDto[] => {
  const { fieldId } = element;
  if (element.type === FormElementType.DateRange) {
    const { from, to } = value as { from?: string; to?: string };
    if (isEmpty(from) || isEmpty(to)) {
      return [{ code: AnswerProblemCode.Required, fieldId }];
    }
    // `YYYY-MM-DD` sorts as text in calendar order.
    return to < from ? [{ code: AnswerProblemCode.RangeOrder, fieldId }] : [];
  }
  if (element.type === FormElementType.ShortText && !fitsFormat(element.format, value as string)) {
    return [{ code: AnswerProblemCode.InvalidFormat, fieldId, params: { format: element.format } }];
  }
  return [];
};

/** Whether the question's "Other, please specify" option is chosen. */
const isSpecifyChosen = (element: AnsweredElement, value: unknown): boolean => {
  const specifyOption = (element.options ?? []).find((option) => option.specify);
  return Boolean(specifyOption && chosenOptionIds(element, value)?.includes(specifyOption.optionId));
};

/** The "please specify" text: a string of up to 500 characters, only while its option is chosen. */
const checkSpecify = (element: AnsweredElement, value: unknown, specifyText: unknown): FormProblemDto[] => {
  const { fieldId } = element;
  if (!isSpecifyChosen(element, value)) {
    return [{ code: AnswerProblemCode.SpecifyNotAllowed, fieldId }];
  }
  if (typeof specifyText !== 'string') {
    return [{ code: AnswerProblemCode.WrongType, fieldId }];
  }
  return specifyText.length > SPECIFY_MAX_LENGTH
    ? [{ code: AnswerProblemCode.TooLong, fieldId, params: { limit: SPECIFY_MAX_LENGTH } }]
    : [];
};
