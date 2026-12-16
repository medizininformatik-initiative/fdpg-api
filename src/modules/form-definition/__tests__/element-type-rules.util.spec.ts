import { EXAMPLE_MAX_LENGTH } from '../constants/element-limits.constants';
import { FormElementType } from '../enum/form-definition.enum';
import { FormElement } from '../schema/form-definition.schema';
import { checkElementTypes, ElementTypeProblemCode, normalizeElementType } from '../utils/element-type-rules.util';

const option = (optionId: string, de = 'Ja', en = 'Yes', specify?: boolean) => ({
  optionId,
  label: { de, en },
  ...(specify ? { specify } : {}),
});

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

describe('normalizeElementType (FDPG-10)', () => {
  it('gives a short text the default limit of 500 and drops options', () => {
    const result = normalizeElementType(element({ options: [option('o1')] }));
    expect(result.maxLength).toBe(500);
    expect(result.options).toBeUndefined();
  });

  it('gives a long text the default limit of 10,000 and keeps a set limit and the example', () => {
    expect(normalizeElementType(element({ type: FormElementType.LongText })).maxLength).toBe(10000);
    const result = normalizeElementType(
      element({ type: FormElementType.LongText, maxLength: 6000, example: { de: 'Beispiel', en: 'Example' } }),
    );
    expect(result.maxLength).toBe(6000);
    expect(result.example).toEqual({ de: 'Beispiel', en: 'Example' });
  });

  it.each([FormElementType.SingleChoice, FormElementType.MultipleChoice, FormElementType.Dropdown])(
    'keeps the options of %s and drops limit and example',
    (type) => {
      const result = normalizeElementType(
        element({ type, maxLength: 300, example: { de: 'x' }, options: [option('o1'), option('o2')] }),
      );
      expect(result.options).toHaveLength(2);
      expect(result.maxLength).toBeUndefined();
      expect(result.example).toBeUndefined();
    },
  );

  it('gives a choice without options an empty list, so the check can name it', () => {
    expect(normalizeElementType(element({ type: FormElementType.Dropdown })).options).toEqual([]);
  });

  it('keeps "please specify" only where it is true', () => {
    const result = normalizeElementType(
      element({
        type: FormElementType.SingleChoice,
        options: [{ ...option('o1'), specify: false }, option('o2', 'Andere', 'Other', true)],
      }),
    );
    expect(result.options[0]).not.toHaveProperty('specify');
    expect(result.options[1].specify).toBe(true);
  });

  it('drops options, limit and example of a date', () => {
    const result = normalizeElementType(
      element({ type: FormElementType.Date, maxLength: 10, example: { de: 'x' }, options: [option('o1')] }),
    );
    expect(result).toEqual(expect.objectContaining({ options: undefined, maxLength: undefined, example: undefined }));
  });
});

describe('checkElementTypes (FDPG-10)', () => {
  const codes = (elements: FormElement[]) => {
    const { errors, warnings } = checkElementTypes(elements);
    return { errors: errors.map((problem) => problem.code), warnings: warnings.map((problem) => problem.code) };
  };

  it('finds nothing in well-formed questions of every type', () => {
    expect(
      checkElementTypes([
        element({ fieldId: 'a', type: FormElementType.ShortText, maxLength: 500 }),
        element({ fieldId: 'b', type: FormElementType.LongText, maxLength: 10000, example: { de: 'x', en: 'x' } }),
        element({ fieldId: 'c', type: FormElementType.SingleChoice, options: [option('o1'), option('o2')] }),
        element({ fieldId: 'd', type: FormElementType.MultipleChoice, options: [option('o1'), option('o2')] }),
        element({
          fieldId: 'e',
          type: FormElementType.Dropdown,
          options: [option('o1'), option('o2', 'A', 'O', true)],
        }),
        element({ fieldId: 'f', type: FormElementType.Date }),
      ]),
    ).toEqual({ errors: [], warnings: [] });
  });

  it('refuses a choice with fewer than two options', () => {
    const { errors } = checkElementTypes([element({ type: FormElementType.SingleChoice, options: [option('o1')] })]);
    expect(errors).toEqual([
      { code: ElementTypeProblemCode.ChoiceTooFewOptions, fieldId: 'f1', page: 4, params: { min: 2 } },
    ]);
  });

  it('refuses an empty option and warns about an option in one language', () => {
    const { errors, warnings } = checkElementTypes([
      element({ type: FormElementType.Dropdown, options: [option('o1', ' ', ''), option('o2', 'Nein', '')] }),
    ]);
    expect(errors).toEqual([
      { code: ElementTypeProblemCode.OptionLabelMissing, fieldId: 'f1', page: 4, params: { optionId: 'o1' } },
    ]);
    expect(warnings).toEqual([
      {
        code: ElementTypeProblemCode.OptionLabelLanguageMissing,
        fieldId: 'f1',
        page: 4,
        params: { optionId: 'o2', language: 'en' },
      },
    ]);
  });

  it('refuses two "please specify" options', () => {
    expect(
      codes([
        element({
          type: FormElementType.MultipleChoice,
          options: [option('o1', 'A', 'A', true), option('o2', 'B', 'B', true)],
        }),
      ]).errors,
    ).toEqual([ElementTypeProblemCode.SpecifyMoreThanOne]);
  });

  it.each([
    [FormElementType.LongText, 4999, { min: 5000, max: 10000 }],
    [FormElementType.ShortText, 501, { min: 1, max: 500 }],
  ])('refuses a %s limit of %d', (type, maxLength, params) => {
    expect(checkElementTypes([element({ type, maxLength })]).errors).toEqual([
      { code: ElementTypeProblemCode.TextLimitOutOfRange, fieldId: 'f1', page: 4, params },
    ]);
  });

  it('accepts an example of exactly 5,000 characters and refuses a longer one (FDPG-23)', () => {
    const full = 'x'.repeat(EXAMPLE_MAX_LENGTH);
    expect(codes([element({ type: FormElementType.LongText, example: { de: full, en: full } })]).errors).toEqual([]);
    expect(
      checkElementTypes([element({ type: FormElementType.LongText, example: { de: `${full}x` } })]).errors,
    ).toEqual([
      { code: ElementTypeProblemCode.ExampleTooLong, fieldId: 'f1', page: 4, params: { language: 'de', limit: 5000 } },
    ]);
  });

  it('does not check retired questions', () => {
    expect(codes([element({ type: FormElementType.SingleChoice, options: [], retired: true })])).toEqual({
      errors: [],
      warnings: [],
    });
  });
});

const problemCodes = (elements: FormElement[]) => {
  const { errors, warnings } = checkElementTypes(elements);
  return { errors: errors.map((problem) => problem.code), warnings: warnings.map((problem) => problem.code) };
};

describe('headings and information texts (FDPG-12)', () => {
  it('keeps the text of an information text and drops required, help and what questions use', () => {
    const result = normalizeElementType(
      element({
        type: FormElementType.Info,
        text: { de: 'Bitte beachten:\nZweite Zeile', en: 'Please note:\nSecond line' },
        required: true,
        help: { de: 'Hilfe', en: 'Help' },
        maxLength: 500,
        options: [option('o1')],
      }),
    );
    expect(result.text).toEqual({ de: 'Bitte beachten:\nZweite Zeile', en: 'Please note:\nSecond line' });
    expect(result).toEqual(
      expect.objectContaining({ required: false, help: undefined, maxLength: undefined, options: undefined }),
    );
  });

  it('keeps a heading as its label, never required, and drops a stray text', () => {
    const result = normalizeElementType(
      element({ type: FormElementType.Heading, required: true, text: { de: 'x' }, help: { de: 'x' } }),
    );
    expect(result).toEqual(expect.objectContaining({ required: false, text: undefined, help: undefined }));
    expect(result.label).toEqual({ de: 'Frage', en: 'Question' });
  });

  it('drops the information text of a question', () => {
    expect(normalizeElementType(element({ text: { de: 'x' } })).text).toBeUndefined();
  });

  it('refuses an empty information text', () => {
    expect(checkElementTypes([element({ type: FormElementType.Info, text: { de: ' ', en: '' } })]).errors).toEqual([
      { code: ElementTypeProblemCode.InfoTextEmpty, fieldId: 'f1', page: 4 },
    ]);
    expect(problemCodes([element({ type: FormElementType.Info })]).errors).toEqual([
      ElementTypeProblemCode.InfoTextEmpty,
    ]);
  });

  it('warns about an information text in one language', () => {
    expect(checkElementTypes([element({ type: FormElementType.Info, text: { en: 'Note' } })]).warnings).toEqual([
      { code: ElementTypeProblemCode.InfoTextLanguageMissing, fieldId: 'f1', page: 4, params: { language: 'de' } },
    ]);
  });

  it('does not check a retired information text', () => {
    expect(problemCodes([element({ type: FormElementType.Info, retired: true })]).errors).toEqual([]);
  });
});

describe('help texts (FDPG-24)', () => {
  it('keeps the help text of an answerable question', () => {
    expect(normalizeElementType(element({ help: { de: 'Hilfe', en: 'Help' } })).help).toEqual({
      de: 'Hilfe',
      en: 'Help',
    });
  });

  it('accepts a question without help and with help in both languages', () => {
    expect(problemCodes([element({}), element({ fieldId: 'f2', help: { de: 'Hilfe', en: 'Help' } })]).warnings).toEqual(
      [],
    );
  });

  it('warns about a help text in one language only', () => {
    expect(checkElementTypes([element({ help: { de: 'Nur Deutsch', en: ' ' } })]).warnings).toEqual([
      { code: ElementTypeProblemCode.HelpLanguageMissing, fieldId: 'f1', page: 4, params: { language: 'en' } },
    ]);
  });
});

describe('info texts of the "Type of use" options (FDPG-7)', () => {
  const typeOfUse = (options: FormElement['options']) =>
    element({ basicField: 'typeOfUse', page: 5, type: FormElementType.MultipleChoice, options });
  const withHelp = (optionId: string, help: { de?: string; en?: string }) => ({ ...option(optionId), help });

  it('keeps the info text of a "Type of use" option', () => {
    const result = normalizeElementType(typeOfUse([withHelp('o1', { de: 'Info', en: 'Info' }), option('o2')]));
    expect(result.options[0].help).toEqual({ de: 'Info', en: 'Info' });
    expect(result.options[1]).not.toHaveProperty('help');
  });

  it('drops an info text that is blank in both languages', () => {
    const result = normalizeElementType(typeOfUse([withHelp('o1', { de: ' ', en: '' }), option('o2')]));
    expect(result.options[0]).not.toHaveProperty('help');
  });

  it('drops the info text of an option of any other question', () => {
    const result = normalizeElementType(
      element({ type: FormElementType.MultipleChoice, options: [withHelp('o1', { de: 'Info', en: 'Info' }), option('o2')] }),
    );
    expect(result.options[0]).not.toHaveProperty('help');
  });

  it('keeps "please specify" next to an info text', () => {
    const result = normalizeElementType(
      typeOfUse([{ ...withHelp('o1', { en: 'Info' }), specify: true }, option('o2')]),
    );
    expect(result.options[0]).toEqual({ optionId: 'o1', label: { de: 'Ja', en: 'Yes' }, specify: true, help: { en: 'Info' } });
  });

  it('accepts options without an info text and with one in both languages', () => {
    const problems = checkElementTypes([typeOfUse([withHelp('o1', { de: 'Info', en: 'Info' }), option('o2')])]);
    expect(problems).toEqual({ errors: [], warnings: [] });
  });

  it('warns about an info text in one language only, naming the option and the language', () => {
    const problems = checkElementTypes([typeOfUse([withHelp('o1', { de: 'Nur Deutsch' }), option('o2')])]);
    expect(problems.warnings).toEqual([
      {
        code: ElementTypeProblemCode.OptionHelpLanguageMissing,
        fieldId: 'f1',
        page: 5,
        params: { optionId: 'o1', language: 'en' },
      },
    ]);
    expect(problems.errors).toEqual([]);
  });

  it('does not check info texts on the options of other questions', () => {
    const problems = checkElementTypes([
      element({ type: FormElementType.MultipleChoice, options: [withHelp('o1', { de: 'Nur Deutsch' }), option('o2')] }),
    ]);
    expect(problems.warnings).toEqual([]);
  });
});
