import { FormElementDto } from '../dto/form-definition.dto';
import { FormElementType } from '../enum/form-definition.enum';
import { checkAnswers } from '../utils/answer-rules.util';
import {
  checkConditions,
  ConditionProblemCode,
  isElementVisible,
  withoutHiddenAnswers,
} from '../utils/condition-rules.util';

// The ticket's example: "Thesis" as publication type reveals "Academic degree".
const PUBLICATION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEGREE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ARTICLE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const THESIS = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const UNKNOWN = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

const publication = (overrides: Partial<FormElementDto> = {}): FormElementDto => ({
  fieldId: PUBLICATION,
  page: 8,
  order: 0,
  type: FormElementType.SingleChoice,
  label: { en: 'Publication type' },
  required: true,
  options: [
    { optionId: ARTICLE, label: { en: 'Article' } },
    { optionId: THESIS, label: { en: 'Thesis' } },
  ],
  ...overrides,
});

const degree = (overrides: Partial<FormElementDto> = {}): FormElementDto => ({
  fieldId: DEGREE,
  page: 8,
  order: 1,
  type: FormElementType.ShortText,
  label: { en: 'Academic degree' },
  required: true,
  condition: { fieldId: PUBLICATION, optionIds: [THESIS] },
  ...overrides,
});

const codes = (elements: FormElementDto[]) => checkConditions(elements).map((problem) => problem.code);

describe('condition rules (FDPG-11)', () => {
  describe('checkConditions', () => {
    it('accepts a follow-up after its choice trigger', () => {
      expect(codes([publication(), degree()])).toEqual([]);
    });

    it('accepts a follow-up on a later page', () => {
      expect(codes([publication({ page: 5, order: 3 }), degree({ page: 6, order: 0 })])).toEqual([]);
    });

    it('refuses a follow-up whose trigger is gone or retired', () => {
      expect(codes([degree()])).toEqual([ConditionProblemCode.TriggerMissing]);
      expect(codes([publication({ retired: true }), degree()])).toEqual([ConditionProblemCode.TriggerMissing]);
    });

    it('refuses a follow-up whose trigger comes after it', () => {
      expect(codes([publication({ order: 2 }), degree()])).toEqual([ConditionProblemCode.TriggerAfter]);
      expect(codes([publication({ page: 8 }), degree({ page: 7 })])).toEqual([ConditionProblemCode.TriggerAfter]);
    });

    it('refuses a trigger that is not a choice question', () => {
      const text = publication({ type: FormElementType.ShortText, options: undefined });
      expect(codes([text, degree()])).toEqual([ConditionProblemCode.TriggerNotChoice]);
    });

    it('refuses a second level', () => {
      const other = degree({
        fieldId: OTHER,
        order: 2,
        type: FormElementType.Dropdown,
        options: [{ optionId: ARTICLE, label: { en: 'x' } }],
      });
      const third = degree({ order: 3, condition: { fieldId: OTHER, optionIds: [ARTICLE] } });
      expect(codes([publication(), other, third])).toEqual([ConditionProblemCode.Chain]);
    });

    it('refuses a condition without options or with an option the trigger does not have', () => {
      expect(codes([publication(), degree({ condition: { fieldId: PUBLICATION, optionIds: [] } })])).toEqual([
        ConditionProblemCode.OptionMissing,
      ]);
      expect(codes([publication(), degree({ condition: { fieldId: PUBLICATION, optionIds: [UNKNOWN] } })])).toEqual([
        ConditionProblemCode.OptionMissing,
      ]);
    });

    it('does not check a retired follow-up', () => {
      expect(codes([degree({ retired: true })])).toEqual([]);
    });
  });

  describe('visibility', () => {
    const elements = [publication(), degree()];
    const byFieldId = new Map(elements.map((element) => [element.fieldId, element]));

    it('shows the follow-up only while the trigger holds one of its options', () => {
      expect(isElementVisible(degree(), byFieldId, {})).toBe(false);
      expect(isElementVisible(degree(), byFieldId, { [PUBLICATION]: ARTICLE })).toBe(false);
      expect(isElementVisible(degree(), byFieldId, { [PUBLICATION]: THESIS })).toBe(true);
      expect(isElementVisible(publication(), byFieldId, {})).toBe(true);
    });

    it('works with a multiple-choice trigger', () => {
      const multi = publication({ type: FormElementType.MultipleChoice });
      const map = new Map([[PUBLICATION, multi]]);
      expect(isElementVisible(degree(), map, { [PUBLICATION]: [ARTICLE, THESIS] })).toBe(true);
      expect(isElementVisible(degree(), map, { [PUBLICATION]: [ARTICLE] })).toBe(false);
    });

    it('drops the answers of hidden follow-ups and keeps the visible ones', () => {
      expect(
        withoutHiddenAnswers(elements, { [PUBLICATION]: ARTICLE, [DEGREE]: 'PhD', [`${DEGREE}.specify`]: 'x' }),
      ).toEqual({ [PUBLICATION]: ARTICLE });
      expect(withoutHiddenAnswers(elements, { [PUBLICATION]: THESIS, [DEGREE]: 'PhD' })).toEqual({
        [PUBLICATION]: THESIS,
        [DEGREE]: 'PhD',
      });
    });
  });

  describe('required answers at hand-in', () => {
    const elements = [publication(), degree()];
    const required = (answers: Record<string, unknown>) =>
      checkAnswers(elements, answers, { requireComplete: true }).map((problem) => problem.fieldId);

    it('does not require a hidden follow-up', () => {
      expect(required({ [PUBLICATION]: ARTICLE })).toEqual([]);
    });

    it('requires a visible follow-up', () => {
      expect(required({ [PUBLICATION]: THESIS })).toEqual([DEGREE]);
    });
  });
});
