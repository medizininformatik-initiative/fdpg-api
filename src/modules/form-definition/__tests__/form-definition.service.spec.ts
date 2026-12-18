import { BadRequestException, NotFoundException } from '@nestjs/common';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { BASIC_FIELD_CATALOGUE } from '../constants/basic-field-catalogue.constants';
import { FormDraftSaveDto } from '../dto/form-definition.dto';
import {
  BasicFieldRequired,
  BasicFieldSwitch,
  FormDefinitionState,
  FormElementType,
} from '../enum/form-definition.enum';
import { FormDefinitionService } from '../form-definition.service';
import { normalizeBasicFields } from '../utils/basic-field-rules.util';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const KEPT_ID = '0b7c3d3e-3d0f-4b8e-9a51-1d6f2b9f6c11';
const user = { userId: 'nora' } as IRequestUser;

const draft = (overrides: Partial<FormDraftSaveDto> = {}): FormDraftSaveDto => ({
  basicFields: [{ key: 'keywords', enabled: true, required: false }],
  elements: [
    {
      fieldId: KEPT_ID,
      page: 5,
      order: 0,
      type: FormElementType.SingleChoice,
      label: { en: 'Cohort', de: 'Kohorte' },
      options: [{ label: { en: 'Adults' } }],
    },
    { page: 6, order: 0, type: FormElementType.LongText, label: { en: 'Aim' } },
  ],
  ...overrides,
});

describe('FormDefinitionService', () => {
  const query = (result: unknown) => ({
    sort: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(result),
    exec: jest.fn().mockResolvedValue(result),
  });
  const model = { find: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn() };
  const dataSourceConfigService = { getByKey: jest.fn() };
  const service = new FormDefinitionService(model as never, dataSourceConfigService as never);

  beforeEach(() => {
    jest.resetAllMocks();
    model.findOne.mockReturnValue(query(null));
    // An earlier draft gave out KEPT_ID, so a save may keep it (field identity).
    model.find.mockReturnValue(query([{ elements: [{ fieldId: KEPT_ID, options: [] }] }]));
    model.findOneAndUpdate.mockImplementation((_filter, update) =>
      query({ _id: 'f1', ...update.$setOnInsert, ...update.$set }),
    );
    dataSourceConfigService.getByKey.mockResolvedValue({ key: 'GEMTEX' });
  });

  describe('the basic-field catalogue', () => {
    it('holds the ten fields of D2, the three agreed later and the fixed "User", with unique keys', () => {
      const keys = service.getBasicFields().map((field) => field.key);
      expect(keys).toHaveLength(14);
      expect(new Set(keys).size).toBe(14);
    });

    it('tells the web where researchers fill in a field set on another page (18 December 2026)', () => {
      const fields = service.getBasicFields();
      expect(fields.find((field) => field.key === 'projectAbbreviation')).toMatchObject({ page: 6, researcherPage: 1 });
      expect(fields.find((field) => field.key === 'projectTitle')?.researcherPage).toBeUndefined();
    });

    it('lists "User" on page 7, always asked and always required, in today\'s storage', () => {
      const user = BASIC_FIELD_CATALOGUE.find((field) => field.key === 'projectUser');
      expect(user).toMatchObject({
        page: 7,
        switch: BasicFieldSwitch.AlwaysOn,
        required: BasicFieldRequired.Always,
        storage: 'projectUser.projectUserType',
        addedLater: true,
      });
    });

    it('never lets a data source require the start time, the participants, or the three fields agreed later', () => {
      const never = BASIC_FIELD_CATALOGUE.filter((field) => field.required === BasicFieldRequired.Never);
      expect(never.map((field) => field.key).sort()).toEqual([
        'desiredStartTime',
        'participants',
        'projectAbbreviation',
        'projectDuration',
        'projectResponsible',
      ]);
    });

    it('lets a data source switch off project abbreviation, duration and responsible (FDPG-7)', () => {
      const byKey = new Map(BASIC_FIELD_CATALOGUE.map((field) => [field.key, field]));
      for (const key of ['projectAbbreviation', 'projectDuration', 'projectResponsible']) {
        expect(byKey.get(key)).toMatchObject({ switch: BasicFieldSwitch.OnOff, addedLater: true });
      }
      expect(byKey.get('projectAbbreviation')).toMatchObject({ page: 6, researcherPage: 1 });
      expect(byKey.get('projectDuration').page).toBe(6);
      expect(byKey.get('projectResponsible').page).toBe(7);
    });

    it('names an existing parent for every field that depends on one', () => {
      const keys = new Set(BASIC_FIELD_CATALOGUE.map((field) => field.key));
      BASIC_FIELD_CATALOGUE.filter((field) => field.switch === BasicFieldSwitch.WithParent).forEach((field) =>
        expect(keys.has(field.parent)).toBe(true),
      );
    });
  });

  describe('saveDraft', () => {
    it('keeps the field id it was given and generates one for a new element and option', async () => {
      const saved = await service.saveDraft('gemtex', draft(), user);
      const [cohort, aim] = saved.elements.filter((element) => !element.basicField);
      expect(cohort.fieldId).toBe(KEPT_ID);
      expect(cohort.options[0].optionId).toMatch(UUID);
      expect(aim.fieldId).toMatch(UUID);
      expect(aim.fieldId).not.toBe(KEPT_ID);
    });

    it('creates the draft as the open draft of the upper-case key', async () => {
      const saved = await service.saveDraft(' gemtex ', draft(), user);
      expect(model.findOneAndUpdate).toHaveBeenCalledWith(
        { openDraftOf: 'GEMTEX' },
        expect.objectContaining({
          $setOnInsert: expect.objectContaining({ dataSourceKey: 'GEMTEX', state: FormDefinitionState.Draft }),
        }),
        expect.objectContaining({ upsert: true }),
      );
      expect(saved.state).toBe(FormDefinitionState.Draft);
    });

    it('records the newest released version a new draft follows', async () => {
      model.findOne.mockReturnValue(query({ version: 3 }));
      const saved = await service.saveDraft('GEMTEX', draft(), user);
      expect(saved.basedOnVersion).toBe(3);
    });

    it('answers 404 and stores nothing when the key has no data-source record', async () => {
      dataSourceConfigService.getByKey.mockRejectedValue(new NotFoundException('No configured data source'));
      await expect(service.saveDraft('zzskel', draft(), user)).rejects.toThrow(NotFoundException);
      expect(dataSourceConfigService.getByKey).toHaveBeenCalledWith('ZZSKEL');
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('refuses an unknown basic field', async () => {
      await expect(
        service.saveDraft(
          'GEMTEX',
          draft({ basicFields: [{ key: 'shoeSize', enabled: true, required: false }] }),
          user,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('refuses a basic field listed twice', async () => {
      const row = { key: 'keywords', enabled: true, required: false };
      await expect(service.saveDraft('GEMTEX', draft({ basicFields: [row, row] }), user)).rejects.toThrow('twice');
    });

    it('refuses the same field id twice', async () => {
      const element = draft().elements[0];
      await expect(
        service.saveDraft('GEMTEX', draft({ elements: [element, { ...element, order: 1 }] }), user),
      ).rejects.toThrow('twice');
    });

    it('refuses a new type for a question a released version holds (S11)', async () => {
      model.find.mockReturnValue(
        query([
          {
            state: FormDefinitionState.Released,
            elements: [{ fieldId: KEPT_ID, type: FormElementType.SingleChoice, options: [] }],
          },
        ]),
      );
      const changed = { ...draft().elements[0], type: FormElementType.MultipleChoice };

      await expect(service.saveDraft('GEMTEX', draft({ elements: [changed] }), user)).rejects.toThrow(
        'its type cannot change',
      );
      expect(model.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('lets a question change its type while only a draft holds it', async () => {
      model.find.mockReturnValue(
        query([
          {
            state: FormDefinitionState.Draft,
            openDraftOf: 'GEMTEX',
            elements: [{ fieldId: KEPT_ID, type: FormElementType.SingleChoice, options: [] }],
          },
        ]),
      );
      const changed = { ...draft().elements[0], type: FormElementType.MultipleChoice };

      await expect(service.saveDraft('GEMTEX', draft({ elements: [changed] }), user)).resolves.toBeDefined();
    });

    it('leaves the stored page-3 settings alone when the save does not mention them', async () => {
      await service.saveDraft('GEMTEX', draft(), user);
      const update = model.findOneAndUpdate.mock.calls[0][1];
      expect(update.$set).not.toHaveProperty('variables');
      expect(update.$setOnInsert).not.toHaveProperty('variables');
    });

    it('ignores page-3 settings the save carries, so an old editor tab cannot write them back (S3)', async () => {
      const variables = { freeTextRequired: true };
      await service.saveDraft('GEMTEX', draft({ variables }), user);
      const update = model.findOneAndUpdate.mock.calls[0][1];
      expect(update.$set).not.toHaveProperty('variables');
      expect(update.$setOnInsert).not.toHaveProperty('variables');
    });

    it('gives a new draft the page-3 settings of the released version it follows', async () => {
      const released = { freeTextRequired: true, freeTextLabel: { en: 'Anything else?' } };
      model.findOne.mockReturnValue(query({ version: 2, variables: released }));
      await service.saveDraft('GEMTEX', draft({ variables: { freeTextRequired: false } }), user);
      const update = model.findOneAndUpdate.mock.calls[0][1];
      expect(update.$setOnInsert.variables).toEqual(released);
      expect(update.$set).not.toHaveProperty('variables');
    });
  });

  describe('getDraft and validateDraft', () => {
    it('answers 404 when the data source has no draft', async () => {
      await expect(service.getDraft('GEMTEX')).rejects.toThrow(NotFoundException);
      await expect(service.validateDraft('GEMTEX')).rejects.toThrow(NotFoundException);
    });

    it('finds no problems in a draft that keeps the rules and has an own question', async () => {
      model.findOne.mockReturnValue(
        query({
          _id: 'f1',
          dataSourceKey: 'GEMTEX',
          state: FormDefinitionState.Draft,
          basicFields: normalizeBasicFields(),
          elements: [
            {
              fieldId: '2f6d1c3b-8a4e-4d7f-9b2a-5c0e1f3a7d96',
              basicField: 'typeOfUse',
              page: 5,
              order: 0,
              type: FormElementType.MultipleChoice,
              label: { de: 'Art der Nutzung', en: 'Type of use' },
              options: [
                { optionId: 'o1', label: { de: 'Plattform', en: 'Platform' } },
                { optionId: 'o2', label: { de: 'Auszug', en: 'Extract' } },
              ],
            },
            { fieldId: KEPT_ID, page: 5, order: 1, type: FormElementType.ShortText, label: { de: 'Ziel', en: 'Aim' } },
          ],
        }),
      );
      await expect(service.validateDraft('GEMTEX')).resolves.toEqual({ errors: [], warnings: [] });
    });
  });
  describe('getPreviewForms (FDPG-17)', () => {
    const stored = (forms: { live?: object; pending?: object; draft?: object }) =>
      model.findOne.mockImplementation((filter) =>
        query((filter.openDraftOf ? forms.draft : filter.state === 'RELEASED' ? forms.live : forms.pending) ?? null),
      );

    it('lists the live version, the waiting one and the draft, in this order', async () => {
      stored({
        draft: { _id: 'd', state: FormDefinitionState.SentBack },
        pending: { _id: 'p', state: FormDefinitionState.Pending },
        live: { _id: 'l', state: FormDefinitionState.Released, version: 2 },
      });
      const forms = await service.getPreviewForms(' gemtex ');
      expect(forms.map((form) => form._id)).toEqual(['l', 'p', 'd']);
      expect(model.findOne).toHaveBeenCalledWith({ dataSourceKey: 'GEMTEX', state: FormDefinitionState.Released });
    });

    it('takes the newest released version', async () => {
      const released = query({ _id: 'l', state: FormDefinitionState.Released, version: 3 });
      model.findOne.mockReturnValueOnce(released);
      await service.getPreviewForms('GEMTEX');
      expect(released.sort).toHaveBeenCalledWith({ version: -1 });
    });

    it('leaves out what does not exist, and answers an empty list without any form', async () => {
      stored({ live: { _id: 'l', state: FormDefinitionState.Released, version: 1 } });
      expect(await service.getPreviewForms('GEMTEX')).toHaveLength(1);
      stored({});
      expect(await service.getPreviewForms('GEMTEX')).toEqual([]);
    });
  });

  describe('getReleasedVersion and checkConfiguredAnswers', () => {
    const released = {
      _id: 'f2',
      dataSourceKey: 'GEMTEX',
      state: FormDefinitionState.Released,
      version: 2,
      basicFields: normalizeBasicFields(),
      elements: [
        {
          fieldId: KEPT_ID,
          page: 4,
          order: 0,
          type: FormElementType.ShortText,
          label: { de: 'Ziel', en: 'Aim' },
          required: true,
          maxLength: 10,
        },
      ],
    };

    it('reads only the released version asked for, under the upper-case key', async () => {
      model.findOne.mockReturnValue(query(released));
      const form = await service.getReleasedVersion(' gemtex ', 2);
      expect(model.findOne).toHaveBeenCalledWith({
        dataSourceKey: 'GEMTEX',
        state: FormDefinitionState.Released,
        version: 2,
      });
      expect(form.version).toBe(2);
    });

    it('answers 404 when that version was never released', async () => {
      await expect(service.getReleasedVersion('GEMTEX', 9)).rejects.toThrow(NotFoundException);
    });

    it('accepts an unfinished part while the application is saved', async () => {
      model.findOne.mockReturnValue(query(released));
      await expect(service.checkConfiguredAnswers({ key: 'GEMTEX', formVersion: 2, answers: {} })).resolves.toEqual({});
    });

    it('refuses a missing required answer at hand-in and lists the problems', async () => {
      model.findOne.mockReturnValue(query(released));
      const error = await service
        .checkConfiguredAnswers({ key: 'GEMTEX', formVersion: 2 }, { requireComplete: true })
        .catch((caught) => caught);
      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse().problems.map((problem) => problem.code)).toEqual(['ANSWER_REQUIRED']);
    });

    it('also refuses an empty basic field the data source made required, at hand-in only', async () => {
      model.findOne.mockReturnValue(
        query({
          ...released,
          basicFields: normalizeBasicFields().map((row) =>
            row.key === 'keywords' ? { ...row, enabled: true, required: true } : row,
          ),
        }),
      );
      const part = { key: 'GEMTEX', formVersion: 2, answers: { [KEPT_ID]: 'Aim' } };
      const application = {
        userProject: { generalProjectInformation: { projectTitle: 'T', keywords: [] } },
        applicant: { researcher: { firstName: 'N' }, institute: { name: 'U' } },
        projectUser: { projectUserType: 'APPLICANT_AS_PRIVATE_PERSON' },
      };

      await expect(service.checkConfiguredAnswers(part, { application })).resolves.toEqual(part.answers);
      const error = await service
        .checkConfiguredAnswers(part, { requireComplete: true, application })
        .catch((caught) => caught);
      expect(error.getResponse().problems).toEqual([
        expect.objectContaining({ code: 'BASIC_FIELD_REQUIRED', params: { key: 'keywords' } }),
      ]);
    });

    it('drops the answers of a hidden follow-up at hand-in, but not on a save (FDPG-11)', async () => {
      const TRIGGER = '3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
      const YES = '4d2e3f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a';
      const NO = '5e3f4a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b';
      model.findOne.mockReturnValue(
        query({
          ...released,
          elements: [
            {
              fieldId: TRIGGER,
              page: 4,
              order: 0,
              type: FormElementType.SingleChoice,
              label: { en: 'Thesis?' },
              options: [
                { optionId: YES, label: { en: 'Yes' } },
                { optionId: NO, label: { en: 'No' } },
              ],
            },
            { ...released.elements[0], order: 1, condition: { fieldId: TRIGGER, optionIds: [YES] } },
          ],
        }),
      );
      const part = { key: 'GEMTEX', formVersion: 2, answers: { [TRIGGER]: NO, [KEPT_ID]: 'PhD' } };

      await expect(service.checkConfiguredAnswers(part)).resolves.toEqual(part.answers);
      await expect(service.checkConfiguredAnswers(part, { requireComplete: true })).resolves.toEqual({
        [TRIGGER]: NO,
      });
    });

    it('leaves out the answers a duplicate can no longer give, and keeps the others (FDPG-7)', async () => {
      const CHOICE = '3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
      const KEPT = '4d2e3f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a';
      const choice = { page: 4, order: 1, type: FormElementType.SingleChoice, label: { en: 'Cohort' } };
      model.findOne.mockReturnValue(
        query({
          ...released,
          elements: [
            released.elements[0],
            { ...choice, fieldId: CHOICE, options: [{ optionId: 'a', label: { en: 'A' } }] },
            { ...choice, fieldId: KEPT, options: [{ optionId: 'other', label: { en: 'Other' } }] },
          ],
        }),
      );
      const answers = {
        [KEPT_ID]: 'Aim',
        [CHOICE]: 'removed-option',
        [`${CHOICE}.specify`]: 'its text',
        [KEPT]: 'other',
        [`${KEPT}.specify`]: 'no longer asked for',
        'a-removed-field': 'x',
      };
      const part = { key: 'GEMTEX', formVersion: 2, answers };

      await expect(service.checkConfiguredAnswers(part)).rejects.toThrow(BadRequestException);
      await expect(service.checkConfiguredAnswers(part, { dropUnfit: true })).resolves.toEqual({
        [KEPT_ID]: 'Aim',
        [KEPT]: 'other',
      });
    });

    it('refuses an answer that does not fit the form, also while saving', async () => {
      model.findOne.mockReturnValue(query(released));
      await expect(
        service.checkConfiguredAnswers({ key: 'GEMTEX', formVersion: 2, answers: { [KEPT_ID]: 'far too long here' } }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
