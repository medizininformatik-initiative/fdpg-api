import { FormElementType, ShortTextFormat } from '../enum/form-definition.enum';
import { FormElement } from '../schema/form-definition.schema';
import { AnswerProblemCode, checkAnswers, fitsFormat, withoutUnfitAnswers } from '../utils/answer-rules.util';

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

const suggestions = [
  { optionId: 's1', label: { de: 'Ernährung', en: 'Nutrition' } },
  { optionId: 's2', label: { de: 'Diabetes', en: 'Diabetes' } },
];

const form = [
  element('list', FormElementType.SuggestList, { options: suggestions }),
  element('range', FormElementType.DateRange),
  element('mail', FormElementType.ShortText, { maxLength: 500, format: ShortTextFormat.Email }),
  element('number', FormElementType.ShortText, { maxLength: 500, format: ShortTextFormat.Number }),
  element('web', FormElementType.ShortText, { maxLength: 500, format: ShortTextFormat.Url }),
  element('group', FormElementType.Group),
  element('formatted', FormElementType.FormattedText, { text: { en: '<p>Read me</p>' } }),
];

const codesOf = (answers: Record<string, unknown>, requireComplete = false) =>
  checkAnswers(form, answers, { requireComplete }).map(({ code, fieldId }) => `${fieldId}:${code}`);

describe('checkAnswers: the FDPG-10 types', () => {
  describe('list with suggestions', () => {
    it('accepts suggestions and own entries as a list of texts', () => {
      expect(codesOf({ list: ['Nutrition', 'my own keyword'] }, true)).toEqual([]);
    });

    it('refuses a value that is not a list of texts', () => {
      expect(codesOf({ list: 'Nutrition' })).toEqual(['list:ANSWER_WRONG_TYPE']);
      expect(codesOf({ list: ['ok', 3] })).toEqual(['list:ANSWER_WRONG_TYPE']);
      expect(codesOf({ list: ['ok', '  '] })).toEqual(['list:ANSWER_WRONG_TYPE']);
    });

    it('refuses an entry over 500 characters and more than 50 entries', () => {
      expect(codesOf({ list: ['x'.repeat(501)] })).toEqual(['list:ANSWER_TOO_LONG']);
      expect(codesOf({ list: ['x'.repeat(500)] })).toEqual([]);
      expect(codesOf({ list: Array.from({ length: 51 }, (_, index) => `k${index}`) })).toEqual([
        'list:ANSWER_TOO_MANY',
      ]);
      expect(codesOf({ list: Array.from({ length: 50 }, (_, index) => `k${index}`) })).toEqual([]);
    });

    it('requires at least one entry when required', () => {
      const required = [element('list', FormElementType.SuggestList, { options: suggestions, required: true })];
      expect(checkAnswers(required, { list: [] }, { requireComplete: true })[0].code).toBe(AnswerProblemCode.Required);
    });
  });

  describe('date range', () => {
    it('accepts a range in order, and the same day twice', () => {
      expect(codesOf({ range: { from: '2027-01-01', to: '2027-12-31' } }, true)).toEqual([]);
      expect(codesOf({ range: { from: '2027-01-01', to: '2027-01-01' } }, true)).toEqual([]);
    });

    it('refuses a value that is not a range, and an impossible date', () => {
      expect(codesOf({ range: '2027-01-01' })).toEqual(['range:ANSWER_WRONG_TYPE']);
      expect(codesOf({ range: ['2027-01-01', '2027-02-01'] })).toEqual(['range:ANSWER_WRONG_TYPE']);
      expect(codesOf({ range: { from: '2027-01-01', until: '2027-02-01' } })).toEqual(['range:ANSWER_WRONG_TYPE']);
      expect(codesOf({ range: { from: 20270101 } })).toEqual(['range:ANSWER_WRONG_TYPE']);
      expect(codesOf({ range: { from: '2027-02-30' } })).toEqual(['range:ANSWER_INVALID_DATE']);
    });

    it('lets a saved application keep half a range or one in the wrong order', () => {
      expect(codesOf({ range: { from: '2027-01-01' } })).toEqual([]);
      expect(codesOf({ range: { from: '2027-02-01', to: '2027-01-01' } })).toEqual([]);
    });

    it('at hand-in needs both dates, with "to" not before "from"', () => {
      expect(codesOf({ range: { from: '2027-01-01' } }, true)).toEqual(['range:ANSWER_REQUIRED']);
      expect(codesOf({ range: { to: '2027-01-01' } }, true)).toEqual(['range:ANSWER_REQUIRED']);
      expect(codesOf({ range: { from: '2027-02-01', to: '2027-01-01' } }, true)).toEqual(['range:ANSWER_RANGE_ORDER']);
    });

    it('treats a range with neither date as no answer', () => {
      expect(codesOf({ range: { from: '', to: null } }, true)).toEqual([]);
      const required = [element('range', FormElementType.DateRange, { required: true })];
      expect(checkAnswers(required, { range: { from: '' } }, { requireComplete: true })[0].code).toBe(
        AnswerProblemCode.Required,
      );
    });
  });

  describe('short-text formats', () => {
    it('lets a saved application keep a text still being typed', () => {
      expect(codesOf({ mail: 'anna@', number: '1,', web: 'www' })).toEqual([]);
    });

    it('at hand-in checks each format and names it', () => {
      const problems = checkAnswers(
        form,
        { mail: 'anna@', number: 'twelve', web: 'www.rki.de' },
        { requireComplete: true },
      );
      expect(problems).toEqual([
        { code: AnswerProblemCode.InvalidFormat, fieldId: 'mail', params: { format: 'EMAIL' } },
        { code: AnswerProblemCode.InvalidFormat, fieldId: 'number', params: { format: 'NUMBER' } },
        { code: AnswerProblemCode.InvalidFormat, fieldId: 'web', params: { format: 'URL' } },
      ]);
      expect(
        codesOf({ mail: 'anna.muster@rki.de', number: '-12,5', web: 'https://www.rki.de/path?a=1' }, true),
      ).toEqual([]);
    });

    it('still checks the length before the format', () => {
      const short = [element('mail', FormElementType.ShortText, { maxLength: 5, format: ShortTextFormat.Email })];
      expect(checkAnswers(short, { mail: 'anna@rki.de' }, { requireComplete: true }).map((p) => p.code)).toEqual([
        AnswerProblemCode.TooLong,
      ]);
    });
  });

  describe('fitsFormat', () => {
    it.each([
      [ShortTextFormat.Email, 'a@b.de', true],
      [ShortTextFormat.Email, 'a b@c.de', false],
      [ShortTextFormat.Email, 'a@b', false],
      [ShortTextFormat.Number, '42', true],
      [ShortTextFormat.Number, '3.14', true],
      [ShortTextFormat.Number, '3,14', true],
      [ShortTextFormat.Number, '+7', true],
      [ShortTextFormat.Number, '1.000.000', false],
      [ShortTextFormat.Number, '12 mg', false],
      [ShortTextFormat.Url, 'http://rki.de', true],
      [ShortTextFormat.Url, 'https://www.rki.de/DE/Home.html', true],
      [ShortTextFormat.Url, 'ftp://rki.de', false],
      [ShortTextFormat.Url, 'https://localhost', false],
      [ShortTextFormat.Url, 'javascript:alert(1)', false],
      [undefined, 'anything', true],
    ])('%s "%s" fits: %s', (format, value, fits) => {
      expect(fitsFormat(format as ShortTextFormat | undefined, value as string)).toBe(fits);
    });
  });

  it('takes no answer for a group or a formatted text, and never requires them', () => {
    expect(codesOf({ group: 'x', formatted: 'y' })).toEqual([
      'group:ANSWER_UNKNOWN_FIELD',
      'formatted:ANSWER_UNKNOWN_FIELD',
    ]);
    const required = [element('group', FormElementType.Group, { required: true })];
    expect(checkAnswers(required, {}, { requireComplete: true })).toEqual([]);
  });

  it('keeps a fitting list and range when a duplicate drops unfit answers', () => {
    const answers = { list: ['ok'], range: { from: '2027-01-01' }, mail: 'not yet' };
    expect(withoutUnfitAnswers(form, answers)).toEqual(answers);
    expect(withoutUnfitAnswers(form, { list: 'wrong', range: '2027' })).toEqual({});
  });
});
