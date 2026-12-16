import { hasLocalizedText, LocalizedTextDto } from 'src/shared/dto/localized-text.dto';
import {
  EXAMPLE_MAX_LENGTH,
  MIN_CHOICE_OPTIONS,
  TEXT_ELEMENT_TYPES,
  TEXT_LIMITS,
} from '../constants/element-limits.constants';
import { FormElementDto, FormProblemDto } from '../dto/form-definition.dto';
import { CHOICE_ELEMENT_TYPES, FormElementType, isAnswerableType } from '../enum/form-definition.enum';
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
  /** Error: an information text has no text in either language (FDPG-12). Blocks the release request. */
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

/**
 * Keeps only what an element's type uses, so a question whose type changed in the editor carries nothing
 * of its old type: options and "please specify" for choices; answer limit and example text for text
 * questions, with the default limit when none is set; the information text for an information text. Headings
 * and information texts are never required and have no help text (FDPG-12, FDPG-24). Only the options of "Type of
 * use" keep an info text, and only one with text in a language (FDPG-7). Runs on save, before the ids are given.
 */
export const normalizeElementType = <T extends Partial<FormElementDto>>(element: T): T => {
  const isChoice = CHOICE_ELEMENT_TYPES.includes(element.type);
  const isText = TEXT_ELEMENT_TYPES.includes(element.type);
  const isAnswerable = isAnswerableType(element.type);
  const keepsOptionHelp = isTypeOfUse(element);
  return {
    ...element,
    options: isChoice
      ? (element.options ?? []).map(({ specify, help, ...option }) => ({
          ...option,
          ...(specify ? { specify: true } : {}),
          ...(keepsOptionHelp && hasLocalizedText(help) ? { help } : {}),
        }))
      : undefined,
    maxLength: isText ? (element.maxLength ?? TEXT_LIMITS[element.type].default) : undefined,
    example: isText ? element.example : undefined,
    text: element.type === FormElementType.Info ? element.text : undefined,
    help: isAnswerable ? element.help : undefined,
    required: isAnswerable ? element.required : false,
  };
};

type CheckedElement = Pick<
  FormElementDto,
  'fieldId' | 'page' | 'type' | 'options' | 'maxLength' | 'example' | 'text' | 'help' | 'retired'
> & { basicField?: string };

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

    if (CHOICE_ELEMENT_TYPES.includes(element.type)) {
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

    if (element.type === FormElementType.Info) {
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

  return { errors, warnings };
};
