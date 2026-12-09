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
  const model = { findOne: jest.fn(), findOneAndUpdate: jest.fn() };
  const dataSourceConfigService = { getByKey: jest.fn() };
  const service = new FormDefinitionService(model as never, dataSourceConfigService as never);

  beforeEach(() => {
    jest.resetAllMocks();
    model.findOne.mockReturnValue(query(null));
    model.findOneAndUpdate.mockImplementation((_filter, update) =>
      query({ _id: 'f1', ...update.$setOnInsert, ...update.$set }),
    );
    dataSourceConfigService.getByKey.mockResolvedValue({ key: 'GEMTEX' });
  });

  describe('the basic-field catalogue', () => {
    it('holds the ten fields of D2 with unique keys', () => {
      const keys = service.getBasicFields().map((field) => field.key);
      expect(keys).toHaveLength(10);
      expect(new Set(keys).size).toBe(10);
    });

    it('never lets a data source require the start time or the participants', () => {
      const never = BASIC_FIELD_CATALOGUE.filter((field) => field.required === BasicFieldRequired.Never);
      expect(never.map((field) => field.key).sort()).toEqual(['desiredStartTime', 'participants']);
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
      expect(saved.elements[0].fieldId).toBe(KEPT_ID);
      expect(saved.elements[0].options[0].optionId).toMatch(UUID);
      expect(saved.elements[1].fieldId).toMatch(UUID);
      expect(saved.elements[1].fieldId).not.toBe(KEPT_ID);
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
  });

  describe('getDraft and validateDraft', () => {
    it('answers 404 when the data source has no draft', async () => {
      await expect(service.getDraft('GEMTEX')).rejects.toThrow(NotFoundException);
      await expect(service.validateDraft('GEMTEX')).rejects.toThrow(NotFoundException);
    });

    it('finds no problems yet in an existing draft', async () => {
      model.findOne.mockReturnValue(query({ _id: 'f1', dataSourceKey: 'GEMTEX', state: FormDefinitionState.Draft }));
      await expect(service.validateDraft('GEMTEX')).resolves.toEqual({ errors: [], warnings: [] });
    });
  });
});
