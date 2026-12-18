import { BadRequestException } from '@nestjs/common';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { FormDraftSaveDto } from '../dto/form-definition.dto';
import { FormDefinitionState, FormElementType } from '../enum/form-definition.enum';
import { FormDefinitionService } from '../form-definition.service';
import { OwnQuestionProblemCode } from '../utils/own-question-rules.util';
import { ElementTypeProblemCode } from '../utils/element-type-rules.util';
import { BasicFieldProblemCode, normalizeBasicFields } from '../utils/basic-field-rules.util';

/** The "Type of use" question every form holds (FDPG-7), complete, so it adds no problem of its own. */
const TYPE_OF_USE = {
  fieldId: '2f6d1c3b-8a4e-4d7f-9b2a-5c0e1f3a7d96',
  basicField: 'typeOfUse',
  page: 5,
  order: 0,
  type: FormElementType.MultipleChoice,
  label: { de: 'Art der Nutzung', en: 'Type of use' },
  required: true,
  options: [
    { optionId: 'a1b2c3d4-0001-4000-8000-000000000001', label: { de: 'Plattform', en: 'Platform' } },
    { optionId: 'a1b2c3d4-0001-4000-8000-000000000002', label: { de: 'Auszug', en: 'Extract' } },
  ],
};

/** The data source's own questions, without "Type of use". */
const own = <T extends { basicField?: string }>(elements: T[]): T[] => elements.filter((e) => !e.basicField);

/** FDPG-7 on top of the skeleton: the catalogue's rules on save, field identity and "Check for problems". */
describe('FormDefinitionService rules', () => {
  const FIELD = '0b7c3d3e-3d0f-4b8e-9a51-1d6f2b9f6c11';
  const OPTION = '7d1f0e7a-5b8c-4a3e-9f21-6c0d2e4b8a90';
  const UNKNOWN = '11111111-2222-4333-8444-555555555555';
  const user = { userId: 'nora' } as IRequestUser;

  const query = (result: unknown) => ({
    sort: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(result),
    exec: jest.fn().mockResolvedValue(result),
  });
  const model = { find: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn() };
  const dataSourceConfigService = { getByKey: jest.fn() };
  const service = new FormDefinitionService(model as never, dataSourceConfigService as never);

  const save = (dto: Partial<FormDraftSaveDto>) =>
    service.saveDraft('GEMTEX', { basicFields: [], elements: [], ...dto }, user);

  beforeEach(() => {
    jest.resetAllMocks();
    model.findOne.mockReturnValue(query(null));
    model.find.mockReturnValue(
      query([{ elements: [{ fieldId: FIELD, options: [{ optionId: OPTION, label: { en: 'Adults' } }] }] }]),
    );
    model.findOneAndUpdate.mockImplementation((_filter, update) =>
      query({ _id: 'f1', ...update.$setOnInsert, ...update.$set }),
    );
    dataSourceConfigService.getByKey.mockResolvedValue({ key: 'GEMTEX' });
  });

  describe('saveDraft applies the basic-field rules', () => {
    it('stores one row per catalogue field, corrected by the rules', async () => {
      const saved = await save({
        basicFields: [
          { key: 'projectTitle', enabled: false, required: false },
          { key: 'participants', enabled: true, required: true },
          { key: 'projectFunding', enabled: false, required: true },
          { key: 'fundingReferenceNumber', enabled: true, required: true },
        ],
      });
      const rows = new Map(saved.basicFields.map((row) => [row.key, row]));
      expect(saved.basicFields).toHaveLength(14);
      expect(rows.get('projectTitle')).toEqual({ key: 'projectTitle', enabled: true, required: true });
      expect(rows.get('participants').required).toBe(false);
      expect(rows.get('projectFunding')).toEqual({ key: 'projectFunding', enabled: false, required: false });
      expect(rows.get('fundingReferenceNumber').enabled).toBe(false);
    });

    it('asks the three fields added later and never requires them, even when a draft says so (FDPG-7)', async () => {
      const saved = await save({
        basicFields: [
          { key: 'projectAbbreviation', enabled: false, required: true },
          { key: 'projectDuration', enabled: true, required: true },
        ],
      });
      const rows = new Map(saved.basicFields.map((row) => [row.key, row]));
      expect(rows.get('projectAbbreviation')).toEqual({ key: 'projectAbbreviation', enabled: false, required: false });
      expect(rows.get('projectDuration')).toEqual({ key: 'projectDuration', enabled: true, required: false });
      expect(rows.get('projectResponsible')).toEqual({ key: 'projectResponsible', enabled: true, required: false });
    });

    it('still refuses an unknown basic field before applying the rules', async () => {
      await expect(save({ basicFields: [{ key: 'shoeSize', enabled: true, required: false }] })).rejects.toThrow(
        BadRequestException,
      );
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });
  });

  describe('saveDraft keeps field identity', () => {
    const element = { page: 5, order: 0, type: FormElementType.SingleChoice, label: { en: 'Cohort' } };

    it('looks up the ids of every draft and version of the data source', async () => {
      await save({});
      expect(model.find).toHaveBeenCalledWith({ dataSourceKey: 'GEMTEX' });
    });

    it('keeps a field id and an option id the data source gave out', async () => {
      const saved = await save({
        elements: [{ ...element, fieldId: FIELD, options: [{ optionId: OPTION, label: { en: 'Adults' } }] }],
      });
      expect(own(saved.elements)[0].fieldId).toBe(FIELD);
      expect(own(saved.elements)[0].options[0].optionId).toBe(OPTION);
    });

    it('stores the info texts of the "Type of use" options and drops them on other questions (FDPG-7)', async () => {
      const saved = await save({
        elements: [
          {
            basicField: 'typeOfUse',
            page: 5,
            order: 0,
            type: FormElementType.MultipleChoice,
            label: { en: 'Type of use' },
            options: [
              { label: { en: 'Platform' }, help: { de: 'Auf dem Server', en: 'On the server' } },
              { label: { en: 'Extract' } },
            ],
          },
          {
            ...element,
            fieldId: FIELD,
            options: [{ optionId: OPTION, label: { en: 'Adults' }, help: { en: 'Dropped' } }],
          },
        ] as never,
      });
      const typeOfUse = saved.elements.find((candidate) => candidate.basicField === 'typeOfUse');
      expect(typeOfUse.options[0].help).toEqual({ de: 'Auf dem Server', en: 'On the server' });
      expect(typeOfUse.options[1]).not.toHaveProperty('help');
      expect(own(saved.elements)[0].options[0]).not.toHaveProperty('help');
    });

    it('refuses a field id the data source never gave out', async () => {
      await expect(save({ elements: [{ ...element, fieldId: UNKNOWN }] })).rejects.toThrow(
        'is not a field of this data source',
      );
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it("refuses an option id that is not one of the field's options", async () => {
      await expect(
        save({ elements: [{ ...element, fieldId: FIELD, options: [{ optionId: UNKNOWN, label: { en: 'X' } }] }] }),
      ).rejects.toThrow('is not an option of field');
    });

    it("refuses another field's option id on a new field", async () => {
      await expect(
        save({ elements: [{ ...element, options: [{ optionId: OPTION, label: { en: 'X' } }] }] }),
      ).rejects.toThrow('is not an option of field');
    });
  });

  describe('validateDraft', () => {
    const AIM = { fieldId: FIELD, page: 5, order: 1, type: FormElementType.ShortText, label: { en: 'Aim' } };
    const stored = (overrides: Record<string, unknown>) =>
      model.findOne.mockReturnValue(
        query({
          _id: 'f1',
          dataSourceKey: 'GEMTEX',
          state: FormDefinitionState.Draft,
          basicFields: normalizeBasicFields(),
          ...overrides,
          elements: [TYPE_OF_USE, ...((overrides.elements as unknown[]) ?? [AIM])],
        }),
      );

    it('reports broken basic-field rules as errors', async () => {
      const basicFields = normalizeBasicFields().map((row) =>
        row.key === 'projectTitle' ? { ...row, enabled: false } : row,
      );
      stored({ basicFields });
      const result = await service.validateDraft('GEMTEX');
      expect(result.errors).toEqual([
        { code: BasicFieldProblemCode.AlwaysOn, page: 6, params: { key: 'projectTitle' } },
      ]);
    });

    it('reports basic fields missing from a draft saved before the rules', async () => {
      stored({ basicFields: [] });
      const result = await service.validateDraft('GEMTEX');
      expect(result.errors).toHaveLength(10);
      expect(result.errors.every((p) => p.code === BasicFieldProblemCode.Missing)).toBe(true);
    });

    it('warns when the draft has no own question', async () => {
      stored({ elements: [] });
      expect(await service.validateDraft('GEMTEX')).toEqual({
        errors: [],
        warnings: [{ code: OwnQuestionProblemCode.NoOwnQuestions }],
      });
    });

    it('counts only questions that are not retired', async () => {
      stored({
        elements: [
          { fieldId: FIELD, page: 5, order: 0, type: FormElementType.ShortText, label: { en: 'Aim' }, retired: true },
        ],
      });
      expect((await service.validateDraft('GEMTEX')).warnings).toEqual([
        { code: OwnQuestionProblemCode.NoOwnQuestions },
      ]);
    });

    it('does not warn about a form without own questions once a version is released', async () => {
      stored({ elements: [], basedOnVersion: 1 });
      expect(await service.validateDraft('GEMTEX')).toEqual({ errors: [], warnings: [] });
    });

    it('reports own-question problems next to the basic-field ones', async () => {
      stored({
        elements: [
          { fieldId: FIELD, page: 5, order: 0, type: FormElementType.ShortText, label: {} },
          { fieldId: OPTION, page: 6, order: 0, type: FormElementType.ShortText, label: { de: 'Ziel' } },
        ],
      });
      const result = await service.validateDraft('GEMTEX');
      expect(result.errors).toEqual([{ code: OwnQuestionProblemCode.LabelMissing, fieldId: FIELD, page: 5 }]);
      expect(result.warnings).toEqual([
        { code: OwnQuestionProblemCode.LabelLanguageMissing, fieldId: OPTION, page: 6, params: { language: 'en' } },
      ]);
    });
  });

  describe('saveDraft orders and retires own questions (FDPG-9)', () => {
    const RELEASED = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    const element = (fieldId: string | undefined, page: number, order: number, retired = false) => ({
      fieldId,
      page,
      order,
      type: FormElementType.ShortText,
      label: { de: 'Frage', en: 'Question' },
      retired,
    });

    beforeEach(() => {
      model.find.mockReturnValue(
        query([
          { state: FormDefinitionState.Released, elements: [{ fieldId: RELEASED, options: [] }] },
          { state: FormDefinitionState.Draft, elements: [{ fieldId: FIELD, options: [] }] },
        ]),
      );
    });

    it('stores the questions in page order, numbered from 0 on each page', async () => {
      const saved = await save({
        elements: [element(FIELD, 6, 4), element(RELEASED, 5, 9), element(undefined, 5, 2)],
      });
      expect(own(saved.elements).map((e) => [e.page, e.order])).toEqual([
        [5, 1],
        [5, 2],
        [6, 0],
      ]);
      expect(own(saved.elements)[1].fieldId).toBe(RELEASED);
    });

    it('accepts any number of questions on a page', async () => {
      const many = Array.from({ length: 40 }, (_, i) => element(undefined, 3, i));
      const saved = await save({ elements: [element(RELEASED, 5, 0), ...many] });
      expect(saved.elements.filter((e) => e.page === 3)).toHaveLength(40);
    });

    it('refuses a draft that leaves out a question of a released version', async () => {
      await expect(save({ elements: [element(FIELD, 5, 0)] })).rejects.toThrow('retire it instead of removing it');
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('refuses a draft that leaves out a question of a version waiting for release', async () => {
      model.find.mockReturnValue(
        query([{ state: FormDefinitionState.Pending, elements: [{ fieldId: RELEASED, options: [] }] }]),
      );
      await expect(save({ elements: [element(undefined, 5, 0)] })).rejects.toThrow('retire it instead of removing it');
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('lets a draft delete a question of a version Admin sent back', async () => {
      model.find.mockReturnValue(
        query([{ state: FormDefinitionState.SentBack, elements: [{ fieldId: FIELD, options: [] }] }]),
      );
      const saved = await save({ elements: [] });
      expect(own(saved.elements)).toEqual([]);
    });

    it('keeps a retired question of a released version, marked retired', async () => {
      const saved = await save({ elements: [element(RELEASED, 5, 0, true)] });
      expect(own(saved.elements)).toEqual([expect.objectContaining({ fieldId: RELEASED, retired: true })]);
    });

    it('lets "Ask again" bring a retired question back', async () => {
      const saved = await save({ elements: [element(RELEASED, 5, 0, false)] });
      expect(own(saved.elements)[0].retired).toBe(false);
    });

    it('lets a draft delete a question no version was released with', async () => {
      const saved = await save({ elements: [element(RELEASED, 5, 0)] });
      expect(own(saved.elements).map((e) => e.fieldId)).toEqual([RELEASED]);
    });
  });

  describe('element types (FDPG-10, FDPG-23)', () => {
    it('stores the default limit of a text question and the example text in full', async () => {
      const example = { de: 'B'.repeat(5000), en: 'E'.repeat(5000) };
      const saved = await save({
        elements: [
          { page: 4, order: 0, type: FormElementType.LongText, label: { de: 'Ziel', en: 'Aim' }, example },
          { page: 4, order: 1, type: FormElementType.ShortText, label: { de: 'Kurz', en: 'Short' } },
        ],
      });
      expect(own(saved.elements)[0]).toEqual(expect.objectContaining({ maxLength: 10000, example }));
      expect(own(saved.elements)[1].maxLength).toBe(500);
    });

    it('drops what the type does not use, so a changed type keeps nothing of the old one', async () => {
      const saved = await save({
        elements: [
          {
            fieldId: FIELD,
            page: 4,
            order: 0,
            type: FormElementType.Date,
            label: { en: 'Start' },
            maxLength: 300,
            options: [{ optionId: UNKNOWN, label: { en: 'gone' } }],
          },
        ],
      });
      expect(own(saved.elements)[0].options).toBeUndefined();
      expect(own(saved.elements)[0].maxLength).toBeUndefined();
    });

    it('stores "Other, please specify" on its option', async () => {
      const saved = await save({
        elements: [
          {
            page: 4,
            order: 0,
            type: FormElementType.SingleChoice,
            label: { en: 'Cohort' },
            options: [{ label: { en: 'Adults' } }, { label: { en: 'Other' }, specify: true }],
          },
        ],
      });
      expect(own(saved.elements)[0].options.map((option) => option.specify)).toEqual([undefined, true]);
    });

    it('reports the type problems next to the others', async () => {
      model.findOne.mockReturnValue(
        query({
          _id: 'f1',
          dataSourceKey: 'GEMTEX',
          state: FormDefinitionState.Draft,
          basicFields: normalizeBasicFields(),
          elements: [
            TYPE_OF_USE,
            {
              fieldId: FIELD,
              page: 4,
              order: 0,
              type: FormElementType.Dropdown,
              label: { de: 'Kohorte', en: 'Cohort' },
              options: [{ optionId: OPTION, label: { de: 'Erwachsene' } }],
            },
          ],
        }),
      );
      const result = await service.validateDraft('GEMTEX');
      expect(result.errors.map((problem) => problem.code)).toEqual([ElementTypeProblemCode.ChoiceTooFewOptions]);
      expect(result.warnings.map((problem) => problem.code)).toEqual([
        ElementTypeProblemCode.OptionLabelLanguageMissing,
      ]);
    });
  });

  describe('headings, information texts and help (FDPG-12, FDPG-24)', () => {
    it('stores them in order with the questions, the texts in both languages', async () => {
      const saved = await save({
        elements: [
          {
            page: 4,
            order: 2,
            type: FormElementType.ShortText,
            label: { en: 'Size' },
            help: { de: 'Hilfe', en: 'Help' },
          },
          { page: 4, order: 0, type: FormElementType.Heading, label: { de: 'Kohorte', en: 'Cohort' }, required: true },
          {
            page: 4,
            order: 1,
            type: FormElementType.Info,
            label: {},
            text: { de: 'Bitte beachten:\nZeile 2', en: 'Please note:\nLine 2' },
            help: { en: 'dropped' },
          },
        ],
      });
      expect(own(saved.elements).map((element) => element.type)).toEqual([
        FormElementType.Heading,
        FormElementType.Info,
        FormElementType.ShortText,
      ]);
      expect(own(saved.elements)[0].required).toBe(false);
      expect(own(saved.elements)[1]).toEqual(
        expect.objectContaining({
          text: { de: 'Bitte beachten:\nZeile 2', en: 'Please note:\nLine 2' },
          help: undefined,
        }),
      );
      expect(own(saved.elements)[2].help).toEqual({ de: 'Hilfe', en: 'Help' });
    });

    it('reports an empty information text as an error that blocks the release request', async () => {
      model.findOne.mockReturnValue(
        query({
          _id: 'f1',
          dataSourceKey: 'GEMTEX',
          state: FormDefinitionState.Draft,
          basicFields: normalizeBasicFields(),
          elements: [
            TYPE_OF_USE,
            { fieldId: FIELD, page: 4, order: 0, type: FormElementType.ShortText, label: { de: 'Ziel', en: 'Aim' } },
            { fieldId: OPTION, page: 4, order: 1, type: FormElementType.Info, label: {}, text: {} },
          ],
        }),
      );
      expect((await service.validateDraft('GEMTEX')).errors).toEqual([
        { code: ElementTypeProblemCode.InfoTextEmpty, fieldId: OPTION, page: 4 },
      ]);
    });
  });
});
