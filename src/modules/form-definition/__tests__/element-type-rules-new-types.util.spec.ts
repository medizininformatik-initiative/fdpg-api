import { ElementWidth, FormElementType, ShortTextFormat, TextEmphasis } from '../enum/form-definition.enum';
import { FormElement } from '../schema/form-definition.schema';
import { checkElementTypes, ElementTypeProblemCode, normalizeElementType } from '../utils/element-type-rules.util';
import { checkOwnQuestions, OwnQuestionProblemCode } from '../utils/own-question-rules.util';

const GROUP = '11111111-1111-4111-8111-111111111111';

const element = (overrides: Partial<FormElement>): FormElement => ({
  fieldId: 'f1',
  page: 4,
  order: 0,
  type: FormElementType.ShortText,
  label: { de: 'Frage', en: 'Question' },
  required: false,
  retired: false,
  ...overrides,
});

const codes = (elements: FormElement[]) => {
  const { errors, warnings } = checkElementTypes(elements);
  return { errors: errors.map((problem) => problem.code), warnings: warnings.map((problem) => problem.code) };
};

describe('normalizeElementType: the FDPG-10 types', () => {
  it('keeps the suggestions of a list with suggestions, without "please specify"', () => {
    const result = normalizeElementType(
      element({
        type: FormElementType.SuggestList,
        options: [{ optionId: 'o1', label: { de: 'A', en: 'A' }, specify: true }],
        maxLength: 20,
      }),
    );
    expect(result.options).toEqual([{ optionId: 'o1', label: { de: 'A', en: 'A' } }]);
    expect(result.maxLength).toBeUndefined();
  });

  it('cleans a formatted text with the guide rules and makes it not answerable', () => {
    const result = normalizeElementType(
      element({
        type: FormElementType.FormattedText,
        text: { de: '<p onclick="x()">Hallo <script>alert(1)</script><strong>Welt</strong></p>', en: '<p><br></p>' },
        help: { de: 'Hilfe' },
        required: true,
      }),
    );
    expect(result.text).toEqual({ de: '<p>Hallo <strong>Welt</strong></p>', en: undefined });
    expect(result.help).toBeUndefined();
    expect(result.required).toBe(false);
  });

  it('keeps an information text plain, as it was', () => {
    const text = { de: '<b>stays as typed</b>' };
    expect(normalizeElementType(element({ type: FormElementType.Info, text })).text).toBe(text);
  });

  it('keeps the format on a short text only', () => {
    expect(normalizeElementType(element({ format: ShortTextFormat.Email })).format).toBe(ShortTextFormat.Email);
    expect(
      normalizeElementType(element({ type: FormElementType.LongText, format: ShortTextFormat.Email })).format,
    ).toBeUndefined();
  });

  it('keeps the width and the emphasis only where the type takes them', () => {
    expect(normalizeElementType(element({ width: ElementWidth.Short })).width).toBe(ElementWidth.Short);
    expect(normalizeElementType(element({ type: FormElementType.DateRange, width: ElementWidth.Medium })).width).toBe(
      ElementWidth.Medium,
    );
    expect(normalizeElementType(element({ type: FormElementType.LongText, width: ElementWidth.Short })).width).toBe(
      undefined,
    );
    expect(
      normalizeElementType(element({ type: FormElementType.Info, emphasis: TextEmphasis.Important })).emphasis,
    ).toBe(TextEmphasis.Important);
    expect(normalizeElementType(element({ emphasis: TextEmphasis.Important })).emphasis).toBeUndefined();
  });

  it('puts a group in no group and never makes it a follow-up', () => {
    const result = normalizeElementType(
      element({
        type: FormElementType.Group,
        groupId: GROUP,
        condition: { fieldId: 'trigger', optionIds: ['a'] },
        required: true,
      }),
    );
    expect(result.groupId).toBeUndefined();
    expect(result.condition).toBeUndefined();
    expect(result.required).toBe(false);
  });

  it('keeps the group of a question', () => {
    expect(normalizeElementType(element({ groupId: GROUP })).groupId).toBe(GROUP);
  });
});

describe('checkElementTypes: the FDPG-10 types', () => {
  const group = element({ fieldId: GROUP, type: FormElementType.Group, label: { de: 'Gruppe', en: 'Group' } });

  it('accepts a group that holds a question on its page', () => {
    expect(codes([group, element({ fieldId: 'q1', order: 1, groupId: GROUP })]).errors).toEqual([]);
  });

  it('reports an empty group: no member, only retired members, only a heading, or members on another page', () => {
    expect(codes([group]).errors).toEqual([ElementTypeProblemCode.GroupEmpty]);
    expect(codes([group, element({ fieldId: 'q1', groupId: GROUP, retired: true })]).errors).toEqual([
      ElementTypeProblemCode.GroupEmpty,
    ]);
    expect(codes([group, element({ fieldId: 'h1', type: FormElementType.Heading, groupId: GROUP })]).errors).toEqual([
      ElementTypeProblemCode.GroupEmpty,
    ]);
    expect(codes([group, element({ fieldId: 'q1', page: 5, groupId: GROUP })]).errors).toEqual([
      ElementTypeProblemCode.GroupEmpty,
      ElementTypeProblemCode.GroupMissing,
    ]);
  });

  it('reports a question whose group is gone, retired or not a group', () => {
    expect(codes([element({ groupId: GROUP })]).errors).toEqual([ElementTypeProblemCode.GroupMissing]);
    expect(codes([{ ...group, retired: true }, element({ fieldId: 'q1', groupId: GROUP })]).errors).toEqual([
      ElementTypeProblemCode.GroupMissing,
    ]);
    expect(
      codes([element({ fieldId: GROUP, type: FormElementType.Heading }), element({ fieldId: 'q1', groupId: GROUP })])
        .errors,
    ).toEqual([ElementTypeProblemCode.GroupMissing]);
  });

  it('does not check a retired question for its group', () => {
    expect(codes([element({ groupId: GROUP, retired: true })]).errors).toEqual([]);
  });

  it('needs two suggestions with a text, like a choice question', () => {
    expect(
      codes([element({ type: FormElementType.SuggestList, options: [{ optionId: 'o1', label: { de: 'A' } }] })]),
    ).toEqual({
      errors: [ElementTypeProblemCode.ChoiceTooFewOptions],
      warnings: [ElementTypeProblemCode.OptionLabelLanguageMissing],
    });
  });

  it('needs the text of a formatted text, and warns when one language is missing', () => {
    expect(codes([element({ type: FormElementType.FormattedText, text: {} })]).errors).toEqual([
      ElementTypeProblemCode.InfoTextEmpty,
    ]);
    expect(codes([element({ type: FormElementType.FormattedText, text: { de: '<p>Nur Deutsch</p>' } })])).toEqual({
      errors: [],
      warnings: [ElementTypeProblemCode.InfoTextLanguageMissing],
    });
  });
});

describe('checkOwnQuestions: the FDPG-10 types', () => {
  it('lets a formatted text go without a title, but not a group', () => {
    const { errors } = checkOwnQuestions([
      element({ fieldId: 'ft', type: FormElementType.FormattedText, label: {} }),
      element({ fieldId: 'g', type: FormElementType.Group, label: {} }),
    ]);
    expect(errors).toEqual([{ code: OwnQuestionProblemCode.LabelMissing, fieldId: 'g', page: 4 }]);
  });

  it('counts questions in a group and the new questions towards the page warning, not groups or formatted texts', () => {
    const many = Array.from({ length: 16 }, (_, index) =>
      element({
        fieldId: `q${index}`,
        type: index % 2 ? FormElementType.SuggestList : FormElementType.DateRange,
        groupId: GROUP,
      }),
    );
    const { warnings } = checkOwnQuestions([
      element({ fieldId: GROUP, type: FormElementType.Group }),
      element({ fieldId: 'ft', type: FormElementType.FormattedText }),
      ...many,
    ]);
    expect(warnings).toContainEqual({
      code: OwnQuestionProblemCode.PageOverLimit,
      page: 4,
      params: { count: 16, limit: 15 },
    });
  });
});
