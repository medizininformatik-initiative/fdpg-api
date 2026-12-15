import { BadRequestException } from '@nestjs/common';
import { BasicFieldSettingDto, FormElementDto, FormProblemDto } from '../dto/form-definition.dto';
import { FormElementType, WizardPage } from '../enum/form-definition.enum';
import { BasicFieldProblemCode } from './basic-field-rules.util';

/** Marks the element that is the data source's "Type of use" question; also its key in the basic-field catalogue. */
export const TYPE_OF_USE_KEY = 'typeOfUse';

/** The label is the same for every data source (W-4 decision 3). */
const TYPE_OF_USE_LABEL = { de: 'Art der Nutzung', en: 'Type of use' } as const;

type TypeOfUseElement = Pick<FormElementDto, 'fieldId' | 'help' | 'options'>;

export const isTypeOfUse = (element: { basicField?: string }): boolean => element.basicField === TYPE_OF_USE_KEY;

/**
 * "Type of use" is each data source's own question on page 5 (FDPG-7, W-4 decision 3): always asked, always
 * required, with the options its DataSourceAdmin sets. It is stored as one multiple-choice element, so the
 * answers, the follow-up rules and the preview treat it like every other question. Only its options and its
 * help text are the data source's; the rest is fixed here. It stands first on its page.
 *
 * @param stored the question as the data source's newest draft or version holds it. A save that leaves the
 *   question out keeps it unchanged.
 */
export const withTypeOfUse = (elements: FormElementDto[], stored?: TypeOfUseElement): FormElementDto[] => {
  const isQuestion = (element: FormElementDto) =>
    isTypeOfUse(element) || (stored !== undefined && element.fieldId === stored.fieldId);
  const sent = elements.filter(isQuestion);
  if (sent.length > 1) {
    throw new BadRequestException('A form has one "Type of use" question');
  }
  if (stored && sent[0]?.fieldId && sent[0].fieldId !== stored.fieldId) {
    throw new BadRequestException(`The "Type of use" question of this data source is field ${stored.fieldId}`);
  }

  const source = sent[0] ?? stored;
  const question: FormElementDto = {
    fieldId: stored?.fieldId ?? source?.fieldId,
    basicField: TYPE_OF_USE_KEY,
    page: WizardPage.DataUsage,
    order: -1,
    type: FormElementType.MultipleChoice,
    label: { ...TYPE_OF_USE_LABEL },
    help: source?.help,
    options: source?.options ?? [],
    required: true,
    retired: false,
  };
  return [question, ...elements.filter((element) => !isQuestion(element))];
};

/**
 * The elements of a saved draft for the answer to that save: the n-th one is the n-th one sent, because the form
 * editor gives new questions their ids by place. Only "Type of use" can stand elsewhere, as the API adds it and
 * keeps it first on page 5: it takes the place it was sent at, or the last one when the save left it out.
 *
 * @param saved the elements as stored, in page order
 * @param sent the elements of the save, in page order
 */
export const inSentOrder = <T extends { fieldId?: string; basicField?: string }>(
  saved: T[],
  sent: { fieldId?: string; basicField?: string }[],
): T[] => {
  const question = saved.find(isTypeOfUse);
  if (!question) {
    return saved;
  }
  const place = sent.findIndex((element) => isTypeOfUse(element) || element.fieldId === question.fieldId);
  const own = saved.filter((element) => element !== question);
  return place < 0 ? [...own, question] : [...own.slice(0, place), question, ...own.slice(place)];
};

/**
 * "Check for problems": the form holds the "Type of use" question. A draft saved before this rule has none; saving
 * it again adds the question. Its options are checked like those of every choice question. A missing settings row
 * is reported by `checkBasicFields`, so it is not reported twice.
 */
export const checkTypeOfUse = (
  elements: { basicField?: string }[] = [],
  basicFields: Pick<BasicFieldSettingDto, 'key'>[] = [],
): FormProblemDto[] =>
  elements.some(isTypeOfUse) || !basicFields.some((row) => row.key === TYPE_OF_USE_KEY)
    ? []
    : [{ code: BasicFieldProblemCode.Missing, page: WizardPage.DataUsage, params: { key: TYPE_OF_USE_KEY } }];
