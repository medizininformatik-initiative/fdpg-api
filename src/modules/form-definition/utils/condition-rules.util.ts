import { FormElementDto, FormProblemDto } from '../dto/form-definition.dto';
import { FormElementType } from '../enum/form-definition.enum';
import { specifyAnswerKey } from '../constants/element-limits.constants';

/**
 * Follow-up questions (FDPG-11, FA-6): an element with a `condition` shows only while its trigger question's
 * answer holds one of the condition's options. One level deep: a trigger has no condition of its own.
 */
export enum ConditionProblemCode {
  /** The trigger question is gone or retired. */
  TriggerMissing = 'CONDITION_TRIGGER_MISSING',
  /** The trigger is not a single choice, multiple choice or dropdown question. */
  TriggerNotChoice = 'CONDITION_TRIGGER_NOT_CHOICE',
  /** The trigger is itself a follow-up: only one level is allowed. */
  Chain = 'CONDITION_CHAIN',
  /** The trigger comes after the follow-up (later page, or later on the same page). */
  TriggerAfter = 'CONDITION_TRIGGER_AFTER',
  /** The condition names no option, or an option the trigger does not have. */
  OptionMissing = 'CONDITION_OPTION_MISSING',
}

/** The trigger types of W-4 decision 13. Basic fields with fixed options are not triggers yet (open question). */
export const TRIGGER_ELEMENT_TYPES: readonly FormElementType[] = [
  FormElementType.SingleChoice,
  FormElementType.MultipleChoice,
  FormElementType.Dropdown,
];

type ConditionElement = Pick<
  FormElementDto,
  'fieldId' | 'page' | 'order' | 'type' | 'options' | 'condition' | 'retired'
>;

/** "Check for problems": each follow-up's rule (FDPG-11). These are errors; they block a release request. */
export const checkConditions = (elements: ConditionElement[] = []): FormProblemDto[] => {
  const problems: FormProblemDto[] = [];
  const byFieldId = new Map(elements.map((element) => [element.fieldId, element]));

  for (const element of elements.filter((candidate) => candidate.condition && !candidate.retired)) {
    const where = { fieldId: element.fieldId, page: element.page };
    const trigger = byFieldId.get(element.condition.fieldId);

    if (!trigger || trigger.retired) {
      problems.push({ code: ConditionProblemCode.TriggerMissing, ...where });
      continue;
    }
    if (!TRIGGER_ELEMENT_TYPES.includes(trigger.type)) {
      problems.push({ code: ConditionProblemCode.TriggerNotChoice, ...where });
      continue;
    }
    if (trigger.condition) {
      problems.push({ code: ConditionProblemCode.Chain, ...where });
    }
    const comesFirst = trigger.page < element.page || (trigger.page === element.page && trigger.order < element.order);
    if (!comesFirst) {
      problems.push({ code: ConditionProblemCode.TriggerAfter, ...where });
    }
    const triggerOptionIds = new Set((trigger.options ?? []).map((option) => option.optionId));
    const optionIds = element.condition.optionIds ?? [];
    if (optionIds.length === 0 || optionIds.some((optionId) => !triggerOptionIds.has(optionId))) {
      problems.push({ code: ConditionProblemCode.OptionMissing, ...where });
    }
  }
  return problems;
};

type VisibilityElement = Pick<FormElementDto, 'fieldId' | 'type' | 'condition'>;

const chosenOptionIds = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  return typeof value === 'string' ? [value] : [];
};

/**
 * Whether researchers see the element with these answers. The server decides this from the stored answers
 * (NF-A18); the wizard applies the same rule. A follow-up whose trigger is unknown stays hidden.
 */
export const isElementVisible = (
  element: VisibilityElement,
  byFieldId: ReadonlyMap<string, VisibilityElement>,
  answers: Record<string, unknown> = {},
): boolean => {
  if (!element.condition) {
    return true;
  }
  const trigger = byFieldId.get(element.condition.fieldId);
  if (!trigger) {
    return false;
  }
  const chosen = chosenOptionIds(answers[trigger.fieldId]);
  return (element.condition.optionIds ?? []).some((optionId) => chosen.includes(optionId));
};

/** The answers without those of hidden follow-ups (and their "please specify" texts), for the hand-in. */
export const withoutHiddenAnswers = <T extends Record<string, unknown>>(
  elements: VisibilityElement[] = [],
  answers: T = {} as T,
): T => {
  const byFieldId = new Map(elements.map((element) => [element.fieldId, element]));
  const kept = { ...answers };
  for (const element of elements) {
    if (!isElementVisible(element, byFieldId, answers)) {
      delete kept[element.fieldId];
      delete kept[specifyAnswerKey(element.fieldId)];
    }
  }
  return kept;
};
