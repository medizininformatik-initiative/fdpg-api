import { cleanFormattedText } from 'src/modules/guide/formatted-text/clean-formatted-text';
import { hasLocalizedText, LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import {
  EXAMPLE_MAX_LENGTH,
  MIN_CHOICE_OPTIONS,
  TEXT_ELEMENT_TYPES,
  TEXT_LIMITS,
} from '../constants/element-limits.constants';
import { FormElementDto, FormProblemDto } from '../dto/form-definition.dto';
import {
  CHOICE_ELEMENT_TYPES,
  EMPHASIS_ELEMENT_TYPES,
  FormElementType,
  isAnswerableType,
  OPTION_ELEMENT_TYPES,
  WIDTH_ELEMENT_TYPES,
} from '../enum/form-definition.enum';
import { isTypeOfUse } from './type-of-use.util';

/**
 * Problem codes of the element-type rules (FDPG-10, FDPG-12, FDPG-23, FDPG-24). The web app shows them through the text key
 * `admin.formProblem_<code>`.
 */
export enum ElementTypeProblemCode {
  /** Error: a choice question has fewer than `params.min` options. */
  ChoiceTooFewOptions = 'CHOICE_TOO_FEW_OPTIONS',
  /** Error: an option has no text in either language; `params.optionId` names it. */
  OptionLabelMissing = 'OPTION_LABEL_MISSING',
  /** Warning: an option has a text in one language only; `params.optionId` and `params.language`. */
  OptionLabelLanguageMissing = 'OPTION_LABEL_LANGUAGE_MISSING',
  /** Error: more than one option is "Other, please specify". */
  SpecifyMoreThanOne = 'SPECIFY_MORE_THAN_ONE',
  /** Error: the answer limit of a text question is outside `params.min` to `params.max`. */
  TextLimitOutOfRange = 'TEXT_LIMIT_OUT_OF_RANGE',
  /** Error: the example text is longer than `params.limit` in `params.language`. */
  ExampleTooLong = 'EXAMPLE_TOO_LONG',
  /**
   * Error: an information text (FDPG-12) or a formatted text (FDPG-10) has no text in either language. Blocks the
   * release request.
   */
  InfoTextEmpty = 'INFO_TEXT_EMPTY',
  /** Warning: an information text has a text in one language only; `params.language` names the missing one. */
  InfoTextLanguageMissing = 'INFO_TEXT_LANGUAGE_MISSING',
  /**
   * Warning: a help text exists in one language only (FDPG-24); `params.language` names the missing one.
   * Researchers in that language see the other language's text, as with labels.
   */
  HelpLanguageMissing = 'HELP_LANGUAGE_MISSING',
  /**
   * Warning: the info text of a "Type of use" option exists in one language only (FDPG-7); `params.optionId` and
   * `params.language` name the option and the missing language.
   */
  OptionHelpLanguageMissing = 'OPTION_HELP_LANGUAGE_MISSING',
  /** Error: a group (FDPG-10) holds no question that is still asked. */
  GroupEmpty = 'GROUP_EMPTY',
  /**
   * Error: an element names a group (FDPG-10) that is gone, retired, not a group or on another page. Researchers
   * would see it outside any group.
   */
  GroupMissing = 'GROUP_MISSING',
}

/** The language without a text when exactly one language has one, else undefined. */
const missingLanguage = (text?: LocalizedTextDto): 'de' | 'en' | undefined => {
  const hasDe = Boolean(text?.de?.trim());
  const hasEn = Boolean(text?.en?.trim());
  if (hasDe === hasEn) {
    return undefined;
  }
  return hasDe ? 'en' : 'de';
};

/** A formatted text cleaned per language with the guide's rules (FDPG-6): only the allowed formatting stays. */
const cleanFormattedTexts = (text?: LocalizedTextDto): LocalizedTextDto => ({
  de: cleanFormattedText(text?.de),
  en: cleanFormattedText(text?.en),
});

/** The text an element keeps: plain for an information text, cleaned formatting for a formatted text. */
const textOf = (element: Partial<FormElementDto>): LocalizedTextDto | undefined => {
  if (element.type === FormElementType.Info) {
    return element.text;
  }
  return element.type === FormElementType.FormattedText ? cleanFormattedTexts(element.text) : undefined;
};

/**
 * Keeps only what an element's type uses, so a question whose type changed in the editor carries nothing
 * of its old type: options and "please specify" for choices, options alone for a list with suggestions; answer limit
 * and example text for text questions, with the default limit when none is set; the format for a short text; the
 * text for an information text and, cleaned, for a formatted text; the width and emphasis where the type takes
 * them (FDPG-10). Headings, information texts, groups and formatted texts are never required and have no help text
 * (FDPG-12, FDPG-24). A group sits in no group and is never a follow-up. Only the options of "Type of use" keep an
 * info text, and only one with text in a language (FDPG-7). Runs on save, before the ids are given.
 */
export const normalizeElementType = <T extends Partial<FormElementDto>>(element: T): T => {
  const hasOptions = OPTION_ELEMENT_TYPES.includes(element.type);
  const isChoice = CHOICE_ELEMENT_TYPES.includes(element.type);
  const isText = TEXT_ELEMENT_TYPES.includes(element.type);
  const isAnswerable = isAnswerableType(element.type);
  const isGroup = element.type === FormElementType.Group;
  const keepsOptionHelp = isTypeOfUse(element);
  return {
    ...element,
    options: hasOptions
      ? (element.options ?? []).map(({ specify, help, ...option }) => ({
          ...option,
          ...(isChoice && specify ? { specify: true } : {}),
          ...(keepsOptionHelp && hasLocalizedText(help) ? { help } : {}),
        }))
      : undefined,
    maxLength: isText ? (element.maxLength ?? TEXT_LIMITS[element.type].default) : undefined,
    example: isText ? element.example : undefined,
    text: textOf(element),
    help: isAnswerable ? element.help : undefined,
    required: isAnswerable ? element.required : false,
    format: element.type === FormElementType.ShortText ? element.format : undefined,
    width: WIDTH_ELEMENT_TYPES.includes(element.type) ? element.width : undefined,
    emphasis: EMPHASIS_ELEMENT_TYPES.includes(element.type) ? element.emphasis : undefined,
    groupId: isGroup ? undefined : element.groupId,
    condition: isGroup ? undefined : element.condition,
  };
};

type CheckedElement = Pick<
  FormElementDto,
  'fieldId' | 'page' | 'type' | 'options' | 'maxLength' | 'example' | 'text' | 'help' | 'retired' | 'groupId'
> & { basicField?: string };

/**
 * The group rules (FDPG-10): a group holds at least one question still asked, and an element names only a group
 * that is asked, on its own page. Both are errors: researchers would see an empty box, or the element outside its box.
 */
const checkGroups = (elements: CheckedElement[]): FormProblemDto[] => {
  const problems: FormProblemDto[] = [];
  const active = elements.filter((candidate) => !candidate.retired);
  const byFieldId = new Map(active.map((element) => [element.fieldId, element]));
  for (const element of active) {
    const where = { fieldId: element.fieldId, page: element.page };
    if (element.type === FormElementType.Group) {
      const holdsQuestion = active.some(
        (member) => member.groupId === element.fieldId && member.page === element.page && isAnswerableType(member.type),
      );
      if (!holdsQuestion) {
        problems.push({ code: ElementTypeProblemCode.GroupEmpty, ...where });
      }
    } else if (element.groupId) {
      const group = byFieldId.get(element.groupId);
      if (!group || group.type !== FormElementType.Group || group.page !== element.page) {
        problems.push({ code: ElementTypeProblemCode.GroupMissing, ...where });
      }
    }
  }
  return problems;
};

/**
 * Checks each own question against the rules of its type for "Check for problems" (FDPG-10).
 * Retired questions are not checked: new applications do not show them.
 */
export const checkElementTypes = (
  elements: CheckedElement[] = [],
): { errors: FormProblemDto[]; warnings: FormProblemDto[] } => {
  const errors: FormProblemDto[] = [];
  const warnings: FormProblemDto[] = [];

  for (const element of elements.filter((candidate) => !candidate.retired)) {
    const where = { fieldId: element.fieldId, page: element.page };

    if (OPTION_ELEMENT_TYPES.includes(element.type)) {
      const options = element.options ?? [];
      if (options.length < MIN_CHOICE_OPTIONS) {
        errors.push({
          code: ElementTypeProblemCode.ChoiceTooFewOptions,
          ...where,
          params: { min: MIN_CHOICE_OPTIONS },
        });
      }
      for (const option of options) {
        if (!hasLocalizedText(option.label)) {
          errors.push({
            code: ElementTypeProblemCode.OptionLabelMissing,
            ...where,
            params: { optionId: option.optionId },
          });
        } else if (!option.label.de?.trim() || !option.label.en?.trim()) {
          warnings.push({
            code: ElementTypeProblemCode.OptionLabelLanguageMissing,
            ...where,
            params: { optionId: option.optionId, language: option.label.de?.trim() ? 'en' : 'de' },
          });
        }
        if (isTypeOfUse(element) && missingLanguage(option.help)) {
          warnings.push({
            code: ElementTypeProblemCode.OptionHelpLanguageMissing,
            ...where,
            params: { optionId: option.optionId, language: missingLanguage(option.help) },
          });
        }
      }
      if (options.filter((option) => option.specify).length > 1) {
        errors.push({ code: ElementTypeProblemCode.SpecifyMoreThanOne, ...where });
      }
    }

    const limit = TEXT_LIMITS[element.type];
    if (limit) {
      if (element.maxLength != null && (element.maxLength < limit.min || element.maxLength > limit.max)) {
        errors.push({
          code: ElementTypeProblemCode.TextLimitOutOfRange,
          ...where,
          params: { min: limit.min, max: limit.max },
        });
      }
      for (const language of ['de', 'en'] as const) {
        if ((element.example?.[language]?.length ?? 0) > EXAMPLE_MAX_LENGTH) {
          errors.push({
            code: ElementTypeProblemCode.ExampleTooLong,
            ...where,
            params: { language, limit: EXAMPLE_MAX_LENGTH },
          });
        }
      }
    }

    if (element.type === FormElementType.Info || element.type === FormElementType.FormattedText) {
      if (!hasLocalizedText(element.text)) {
        errors.push({ code: ElementTypeProblemCode.InfoTextEmpty, ...where });
      } else if (missingLanguage(element.text)) {
        warnings.push({
          code: ElementTypeProblemCode.InfoTextLanguageMissing,
          ...where,
          params: { language: missingLanguage(element.text) },
        });
      }
    }

    if (isAnswerableType(element.type) && missingLanguage(element.help)) {
      warnings.push({
        code: ElementTypeProblemCode.HelpLanguageMissing,
        ...where,
        params: { language: missingLanguage(element.help) },
      });
    }
  }

  errors.push(...checkGroups(elements));
  return { errors, warnings };
};
