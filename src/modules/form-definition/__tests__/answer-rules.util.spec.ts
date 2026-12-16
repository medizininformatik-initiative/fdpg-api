import { FormElementType } from '../enum/form-definition.enum';
import { FormElement } from '../schema/form-definition.schema';
import { AnswerProblemCode, checkAnswers, withoutUnfitAnswers } from '../utils/answer-rules.util';

const options = [
  { optionId: 'yes', label: { de: 'Ja', en: 'Yes' } },
  { optionId: 'no', label: { de: 'Nein', en: 'No' } },
  { optionId: 'other', label: { de: 'Andere', en: 'Other' }, specify: true },
];

const element = (fieldId: string, type: FormElementType, overrides: Partial<FormElement> = {}): FormElement => ({
  fieldId,
  page: 4,
  order: 0,
  type,
  label: { de: fieldId, en: fieldId },
  required: false,
  retired: false,
  ...overrides,
});

const form = [
  element('short', FormElementType.ShortText, { maxLength: 20 }),
  element('long', FormElementType.LongText, { maxLength: 5000 }),
  element('single', FormElementType.SingleChoice, { options }),
  element('multi', FormElementType.MultipleChoice, { options }),
  element('drop', FormElementType.Dropdown, { options }),
  element('date', FormElementType.Date),
];

const codesOf = (answers: Record<string, unknown>, requireComplete = false) =>
  checkAnswers(form, answers, { requireComplete }).map(({ code, fieldId }) => `${fieldId}:${code}`);

describe('checkAnswers (FDPG-10, NF-A18)', () => {
  it('accepts a correct answer for every type', () => {
    expect(
      codesOf({
        short: 'Kurz',
        long: 'x'.repeat(5000),
        single: 'yes',
        multi: ['yes', 'other'],
        'multi.specify': 'Etwas anderes',
        drop: 'no',
        date: '2027-02-28',
      }),
    ).toEqual([]);
  });

  it('accepts empty answers while the application is not handed in', () => {
    expect(codesOf({})).toEqual([]);
  });

  it('names every required question left empty at hand-in', () => {
    const required = form.map((question) => ({ ...question, required: true }));
    const problems = checkAnswers(required, { short: ' ', multi: [] }, { requireComplete: true });
    expect(problems.map((problem) => problem.fieldId)).toEqual(['short', 'long', 'single', 'multi', 'drop', 'date']);
    expect(new Set(problems.map((problem) => problem.code))).toEqual(new Set([AnswerProblemCode.Required]));
  });

  it('refuses a text above its limit, with the limit', () => {
    expect(checkAnswers(form, { short: 'x'.repeat(21), long: 'x'.repeat(5001) })).toEqual([
      { code: AnswerProblemCode.TooLong, fieldId: 'short', params: { limit: 20 } },
      { code: AnswerProblemCode.TooLong, fieldId: 'long', params: { limit: 5000 } },
    ]);
  });

  it('uses the default limit when the question has none', () => {
    const noLimit = [element('t', FormElementType.LongText)];
    expect(checkAnswers(noLimit, { t: 'x'.repeat(10000) })).toEqual([]);
    expect(checkAnswers(noLimit, { t: 'x'.repeat(10001) })[0].params).toEqual({ limit: 10000 });
  });

  it.each([
    ['short', 12],
    ['single', ['yes']],
    ['multi', 'yes'],
    ['multi', ['yes', 3]],
    ['date', 20270228],
  ])('refuses a value of the wrong type for %s', (fieldId, value) => {
    expect(codesOf({ [fieldId]: value })).toEqual([`${fieldId}:${AnswerProblemCode.WrongType}`]);
  });

  it('refuses an option the question does not have, or the same option twice', () => {
    expect(codesOf({ single: 'maybe', drop: 'maybe', multi: ['yes', 'yes'] })).toEqual([
      `single:${AnswerProblemCode.UnknownOption}`,
      `multi:${AnswerProblemCode.UnknownOption}`,
      `drop:${AnswerProblemCode.UnknownOption}`,
    ]);
  });

  it.each(['2027-02-29', '2027-13-01', '01.02.2027', '2027-2-1'])('refuses the date %s', (date) => {
    expect(codesOf({ date })).toEqual([`date:${AnswerProblemCode.InvalidDate}`]);
  });

  it('accepts a leap day', () => {
    expect(codesOf({ date: '2028-02-29' })).toEqual([]);
  });

  it('refuses an answer to a field the form does not ask', () => {
    expect(codesOf({ unknown: 'x', 'short.specify': 'x' })).toEqual([
      `unknown:${AnswerProblemCode.UnknownField}`,
      `short:${AnswerProblemCode.SpecifyNotAllowed}`,
    ]);
  });

  describe('"Other, please specify"', () => {
    it('refuses the text while its option is not chosen', () => {
      expect(codesOf({ single: 'yes', 'single.specify': 'x' })).toEqual([
        `single:${AnswerProblemCode.SpecifyNotAllowed}`,
      ]);
    });

    it('refuses more than 500 characters', () => {
      expect(checkAnswers(form, { drop: 'other', 'drop.specify': 'x'.repeat(501) })).toEqual([
        { code: AnswerProblemCode.TooLong, fieldId: 'drop', params: { limit: 500 } },
      ]);
    });

    it('accepts an empty text while the application is not handed in', () => {
      expect(codesOf({ single: 'other', 'single.specify': '' })).toEqual([]);
    });

    it.each([
      ['single', 'other'],
      ['multi', ['yes', 'other']],
      ['drop', 'other'],
    ])('needs the text at hand-in, also in an optional question (%s)', (fieldId, value) => {
      const missing = [`${fieldId}:${AnswerProblemCode.Required}`];
      expect(codesOf({ [fieldId]: value }, true)).toEqual(missing);
      expect(codesOf({ [fieldId]: value, [`${fieldId}.specify`]: '  ' }, true)).toEqual(missing);
      expect(codesOf({ [fieldId]: value, [`${fieldId}.specify`]: 'Etwas anderes' }, true)).toEqual([]);
    });

    it('needs no text at hand-in while another option is chosen', () => {
      expect(codesOf({ single: 'yes', multi: ['no'] }, true)).toEqual([]);
    });

    it('needs no text in a hidden follow-up (FDPG-11)', () => {
      const withFollowUp = [
        element('trigger', FormElementType.SingleChoice, { options }),
        element('follow', FormElementType.SingleChoice, {
          options,
          condition: { fieldId: 'trigger', optionIds: ['yes'] },
        }),
      ];
      const problemsFor = (trigger: string) =>
        checkAnswers(withFollowUp, { trigger, follow: 'other' }, { requireComplete: true });
      expect(problemsFor('no')).toEqual([]);
      expect(problemsFor('yes')).toEqual([{ code: AnswerProblemCode.Required, fieldId: 'follow' }]);
    });
  });

  it('does not require a retired question', () => {
    const retired = [element('old', FormElementType.ShortText, { required: true, retired: true, maxLength: 1 })];
    expect(checkAnswers(retired, {}, { requireComplete: true })).toEqual([]);
  });

  it('takes an answer to a retired question as an unknown field, so it is never stored unchecked (S5)', () => {
    const retired = [
      element('old', FormElementType.ShortText, { retired: true, maxLength: 1 }),
      element('choice', FormElementType.SingleChoice, { retired: true, options }),
    ];
    expect(checkAnswers(retired, { old: 'x'.repeat(100_000), 'choice.specify': 'text' })).toEqual([
      { code: AnswerProblemCode.UnknownField, fieldId: 'old' },
      { code: AnswerProblemCode.UnknownField, fieldId: 'choice.specify' },
    ]);
    expect(withoutUnfitAnswers(retired, { old: 'x', 'choice.specify': 'text' })).toEqual({});
  });

  it('takes no answer to a heading or an information text (FDPG-12)', () => {
    const withText = [
      ...form,
      element('head', FormElementType.Heading),
      element('info', FormElementType.Info, { required: true, text: { en: 'Note' } }),
    ];
    expect(checkAnswers(withText, {}, { requireComplete: false })).toEqual([]);
    expect(checkAnswers(withText, { head: 'x', info: 'y' }).map((problem) => problem.fieldId)).toEqual([
      'head',
      'info',
    ]);
    expect(
      checkAnswers(withText, { head: 'x' }).every((problem) => problem.code === AnswerProblemCode.UnknownField),
    ).toBe(true);
  });

  it('never requires a heading or an information text at hand-in', () => {
    const texts = [element('info', FormElementType.Info, { required: true, text: { en: 'Note' } })];
    expect(checkAnswers(texts, {}, { requireComplete: true })).toEqual([]);
  });
});
