import { hasLocalizedText } from 'src/shared/dto/localized-text.dto';
import { BASIC_FIELD_CATALOGUE } from '../constants/basic-field-catalogue.constants';
import { BasicFieldSettingDto, FormElementDto, FormProblemDto } from '../dto/form-definition.dto';
import { FormElementType, isAnswerableType } from '../enum/form-definition.enum';
import { FormElement } from '../schema/form-definition.schema';
import { isTypeOfUse } from './type-of-use.util';

/**
 * The editor warns above about this many fields to fill in on one page (workshop 1; the prototype's
 * `PAGE_LIMIT`). It is a warning, never a maximum: FA-4 allows any number (FDPG-9).
 */
export const FIELDS_PER_PAGE_WARNING = 15;

/**
 * Problem codes of the own-question rules (FDPG-9). The web app shows them through the text key
 * `admin.formProblem_<code>`.
 */
export enum OwnQuestionProblemCode {
  /** Error: a question has no label in either language. */
  LabelMissing = 'QUESTION_LABEL_MISSING',
  /** Warning: a question has a label in one language only; `params.language` names the missing one. */
  LabelLanguageMissing = 'QUESTION_LABEL_LANGUAGE_MISSING',
  /** Warning: a page has more than `params.limit` fields to fill in; `params.count` says how many. */
  PageOverLimit = 'PAGE_OVER_LIMIT',
  /** Warning: the form has no own question and no released version yet. */
  NoOwnQuestions = 'NO_OWN_QUESTIONS',
}

type OrderedElement = Pick<FormElement, 'page' | 'order'>;

/**
 * Sorts the questions by page, then by `order`, keeping the sent order for equal values, and numbers them
 * 0, 1, 2, … on each page. "Move up" and "Move down" in the editor only change `order`.
 */
export const orderElements = <T extends OrderedElement>(elements: T[]): T[] => {
  const sorted = elements
    .map((element, index) => ({ element, index }))
    .sort((a, b) => a.element.page - b.element.page || a.element.order - b.element.order || a.index - b.index)
    .map(({ element }) => element);

  const nextOrderByPage = new Map<number, number>();
  return sorted.map((element) => {
    const order = nextOrderByPage.get(element.page) ?? 0;
    nextOrderByPage.set(element.page, order + 1);
    return { ...element, order };
  });
};

/**
 * Checks the own questions of a draft for "Check for problems" (FDPG-9). Retired questions are not checked
 * and do not count: new applications do not show them.
 *
 * @param basicFields the draft's basic-field rows; the ones switched on count towards their page's fields
 * @param hasReleasedVersion whether the data source already has a released form version
 */
export const checkOwnQuestions = (
  elements: Pick<FormElementDto, 'fieldId' | 'basicField' | 'page' | 'type' | 'label' | 'retired'>[] = [],
  basicFields: Pick<BasicFieldSettingDto, 'key' | 'enabled'>[] = [],
  hasReleasedVersion = false,
): { errors: FormProblemDto[]; warnings: FormProblemDto[] } => {
  const errors: FormProblemDto[] = [];
  const warnings: FormProblemDto[] = [];
  const active = elements.filter((element) => !element.retired);
  // Headings, information texts, groups and formatted texts are not fields to fill in (FDPG-10, FDPG-12). "Type of
  // use" counts as its basic field.
  const questions = active.filter((element) => isAnswerableType(element.type) && !isTypeOfUse(element));

  for (const element of active) {
    const where = { fieldId: element.fieldId, page: element.page };
    const hasOptionalTitle = element.type === FormElementType.Info || element.type === FormElementType.FormattedText;
    if (hasOptionalTitle && !hasLocalizedText(element.label)) {
      // The title of an information or formatted text is optional; its text is checked with the element types.
      continue;
    }
    if (!hasLocalizedText(element.label)) {
      errors.push({ code: OwnQuestionProblemCode.LabelMissing, ...where });
    } else if (!element.label.de?.trim() || !element.label.en?.trim()) {
      warnings.push({
        code: OwnQuestionProblemCode.LabelLanguageMissing,
        ...where,
        params: { language: element.label.de?.trim() ? 'en' : 'de' },
      });
    }
  }

  const fieldsByPage = new Map<number, number>();
  const count = (page: number) => fieldsByPage.set(page, (fieldsByPage.get(page) ?? 0) + 1);
  const enabledBasicFields = new Set(basicFields.filter((row) => row.enabled).map((row) => row.key));
  // A basic field counts on the page researchers fill it on: the project abbreviation is on page 1.
  BASIC_FIELD_CATALOGUE.filter((field) => enabledBasicFields.has(field.key)).forEach((field) =>
    count(field.researcherPage ?? field.page),
  );
  questions.forEach((element) => count(element.page));

  [...fieldsByPage.entries()]
    .filter(([, fields]) => fields > FIELDS_PER_PAGE_WARNING)
    .sort(([a], [b]) => a - b)
    .forEach(([page, fields]) =>
      warnings.push({
        code: OwnQuestionProblemCode.PageOverLimit,
        page,
        params: { count: fields, limit: FIELDS_PER_PAGE_WARNING },
      }),
    );

  if (questions.length === 0 && !hasReleasedVersion) {
    warnings.push({ code: OwnQuestionProblemCode.NoOwnQuestions });
  }

  return { errors, warnings };
};
