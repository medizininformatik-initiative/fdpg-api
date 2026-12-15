import { IRequestUser } from 'src/shared/types/request-user.interface';
import { FormElementDto } from '../dto/form-definition.dto';
import { FormDefinitionState, FormElementType } from '../enum/form-definition.enum';
import { FormDefinitionService } from '../form-definition.service';
import { checkOwnQuestions, OwnQuestionProblemCode } from '../utils/own-question-rules.util';
import { checkTypeOfUse, inSentOrder, withTypeOfUse } from '../utils/type-of-use.util';
import { normalizeBasicFields } from '../utils/basic-field-rules.util';

/** FDPG-7: "Type of use" is each data source's own required question on page 5, with the options it sets. */
describe('type of use (FDPG-7)', () => {
  const ID = '0b7c3d3e-3d0f-4b8e-9a51-1d6f2b9f6c11';
  const OTHER = '11111111-2222-4333-8444-555555555555';
  const OPTION = '7d1f0e7a-5b8c-4a3e-9f21-6c0d2e4b8a90';
  const options = [{ optionId: OPTION, label: { de: 'Plattform', en: 'Platform' } }];
  const own: FormElementDto = { page: 5, order: 0, type: FormElementType.ShortText, label: { en: 'Aim' } };
  const marked = (overrides: Partial<FormElementDto> = {}): FormElementDto => ({
    ...own,
    basicField: 'typeOfUse',
    ...overrides,
  });

  describe('inSentOrder', () => {
    const question = { fieldId: ID, basicField: 'typeOfUse' };
    const first = { fieldId: 'first' };
    const last = { fieldId: 'last' };

    it('puts the question last when the save left it out, so the others keep their place', () => {
      expect(inSentOrder([first, question, last], [{}, {}])).toEqual([first, last, question]);
    });

    it('puts it where it was sent, with its mark or only with its id', () => {
      expect(inSentOrder([question, first, last], [{}, { basicField: 'typeOfUse' }, {}])).toEqual([
        first,
        question,
        last,
      ]);
      expect(inSentOrder([question, first, last], [{}, {}, { fieldId: ID }])).toEqual([first, last, question]);
    });

    it('leaves a form without the question as it is', () => {
      expect(inSentOrder([first, last], [{}, {}])).toEqual([first, last]);
    });
  });

  describe('withTypeOfUse', () => {
    it('adds the question to a form without it, required and without options', () => {
      const [question, second] = withTypeOfUse([own]);
      expect(question).toEqual(
        expect.objectContaining({
          basicField: 'typeOfUse',
          page: 5,
          type: FormElementType.MultipleChoice,
          label: { de: 'Art der Nutzung', en: 'Type of use' },
          required: true,
          retired: false,
          options: [],
        }),
      );
      expect(second).toBe(own);
    });

    it('takes only the options and the help text from the data source', () => {
      const [question] = withTypeOfUse([
        marked({
          page: 8,
          type: FormElementType.Dropdown,
          label: { en: 'Renamed' },
          required: false,
          retired: true,
          condition: { fieldId: OTHER, optionIds: [OPTION] },
          help: { en: 'Choose one or more' },
          options,
        }),
      ]);
      expect(question).toEqual(
        expect.objectContaining({
          page: 5,
          type: FormElementType.MultipleChoice,
          label: { de: 'Art der Nutzung', en: 'Type of use' },
          required: true,
          retired: false,
          help: { en: 'Choose one or more' },
          options,
        }),
      );
      expect(question.condition).toBeUndefined();
    });

    it('keeps the stored question when a save leaves it out', () => {
      const [question] = withTypeOfUse([own], { fieldId: ID, options });
      expect(question).toEqual(expect.objectContaining({ fieldId: ID, options }));
    });

    it('keeps the identity when it comes without an id, or without its mark', () => {
      expect(withTypeOfUse([marked({ options: [] })], { fieldId: ID, options })[0].fieldId).toBe(ID);
      const unmarked = withTypeOfUse([{ ...own, fieldId: ID }], { fieldId: ID, options });
      expect(unmarked).toHaveLength(1);
      expect(unmarked[0].basicField).toBe('typeOfUse');
    });

    it('refuses a second one and another field in its place', () => {
      expect(() => withTypeOfUse([marked(), marked()])).toThrow('one "Type of use" question');
      expect(() => withTypeOfUse([marked({ fieldId: OTHER })], { fieldId: ID })).toThrow(`is field ${ID}`);
    });
  });

  it('is reported when a draft has none, once', () => {
    const missing = [{ code: 'BASIC_FIELD_MISSING', page: 5, params: { key: 'typeOfUse' } }];
    expect(checkTypeOfUse([own], normalizeBasicFields())).toEqual(missing);
    expect(checkTypeOfUse([marked()], normalizeBasicFields())).toEqual([]);
    expect(checkTypeOfUse([own], [])).toEqual([]);
  });

  it('counts once on its page and is not an own question', () => {
    const fourteen = Array.from({ length: 14 }, () => ({ ...own, label: { de: 'F', en: 'Q' } }));
    const labelled = marked({ label: { de: 'Art der Nutzung', en: 'Type of use' } });
    expect(checkOwnQuestions([labelled, ...fourteen], normalizeBasicFields()).warnings).toEqual([]);
    expect(checkOwnQuestions([labelled], normalizeBasicFields()).warnings).toEqual([
      { code: OwnQuestionProblemCode.NoOwnQuestions },
    ]);
  });

  describe('in the service', () => {
    const query = (result: unknown) => ({
      sort: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(result),
      exec: jest.fn().mockResolvedValue(result),
    });
    const model = { find: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn() };
    const service = new FormDefinitionService(
      model as never,
      { getByKey: jest.fn().mockResolvedValue({ key: 'GEMTEX' }) } as never,
    );
    const stored = (text: string) => ({
      ...marked(),
      fieldId: ID,
      options: [{ optionId: OPTION, label: { en: text } }],
    });

    beforeEach(() => {
      model.findOne.mockReturnValue(query(null));
      model.findOneAndUpdate.mockImplementation((_filter, update) => query({ _id: 'f1', ...update.$set }));
    });

    it('stands first on page 5 and takes the options of the open draft before those of a version', async () => {
      model.find.mockReturnValue(
        query([
          { state: FormDefinitionState.Released, updatedAt: new Date('2026-12-15'), elements: [stored('version')] },
          { state: FormDefinitionState.Draft, openDraftOf: 'GEMTEX', elements: [stored('draft')] },
        ]),
      );
      const saved = await service.saveDraft('GEMTEX', { basicFields: [], elements: [own] }, {} as IRequestUser);
      const { elements } = model.findOneAndUpdate.mock.calls.at(-1)[1].$set;
      expect(elements.map((element: FormElementDto) => [element.basicField, element.order])).toEqual([
        ['typeOfUse', 0],
        [undefined, 1],
      ]);
      expect(elements[0].options[0].label.en).toBe('draft');
      // The answer keeps the order that was sent: the editor gives new questions their ids by place.
      expect(saved.elements.map((element) => element.basicField)).toEqual([undefined, 'typeOfUse']);
    });

    it('must be answered at hand-in', async () => {
      model.findOne.mockReturnValue(
        query({
          version: 1,
          basicFields: normalizeBasicFields(),
          elements: withTypeOfUse([marked({ options })], { fieldId: ID }),
        }),
      );
      const part = { key: 'GEMTEX', formVersion: 1 };
      const refused = await service.checkConfiguredAnswers(part, { requireComplete: true }).catch((error) => error);
      expect(refused.getResponse().problems).toEqual([
        expect.objectContaining({ code: 'ANSWER_REQUIRED', fieldId: ID }),
      ]);
      const answers = { [ID]: [OPTION] };
      await expect(service.checkConfiguredAnswers({ ...part, answers }, { requireComplete: true })).resolves.toEqual(
        answers,
      );
    });
  });
});
