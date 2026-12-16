import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { DataSourceAccessGuard } from 'src/modules/auth/guards/data-source-access.guard';
import { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { FREE_TEXT_MAX_LENGTH, VARIABLE_TEXT_FIELD_ID } from '../constants/variables-settings.constants';
import { FormDefinitionState } from '../enum/form-definition.enum';
import { normalizeBasicFields } from '../utils/basic-field-rules.util';
import { VariablesSettingsSource, VariableTextErrorCode } from '../enum/variables-settings.enum';
import { VariablesSettingsController } from '../variables-settings.controller';
import { VariablesSettingsService } from '../variables-settings.service';

const USER = { userId: 'dsadmin-gemtex' } as IRequestUser;
const DESCRIPTION = { de: 'Beschreiben Sie die Daten', en: 'Describe the data you need' };

describe('VariablesSettingsService', () => {
  const lean = (result: unknown) => ({ lean: jest.fn().mockResolvedValue(result) });
  const sorted = (result: unknown) => ({ sort: jest.fn().mockReturnValue(lean(result)) });
  const chained = (result: unknown) => ({ exec: jest.fn().mockResolvedValue(result) });

  const formModel = {
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    exists: jest.fn(),
  };
  const dataSourceConfigService = { getByKey: jest.fn(), findByKey: jest.fn() };
  const service = new VariablesSettingsService(formModel as never, dataSourceConfigService as never);

  /** `findOne` answers each call in turn, so the service's fall-back order can be driven from a test. */
  const answers = (...results: unknown[]) => {
    results.forEach((result) => formModel.findOne.mockReturnValueOnce(lean(result)));
    formModel.findOne.mockReturnValue(lean(null));
  };

  beforeEach(() => {
    jest.resetAllMocks();
    dataSourceConfigService.getByKey.mockResolvedValue({ key: 'GEMTEX', variableMethod: VariableMethod.A });
    formModel.exists.mockResolvedValue(null);
  });

  describe('getSettings', () => {
    it('reads the open draft first, which is what a save would change', async () => {
      answers({ variables: { freeTextLabel: { en: 'What else?' }, freeTextRequired: true } });

      await expect(service.getSettings(' gemtex ')).resolves.toEqual({
        key: 'GEMTEX',
        variableMethod: VariableMethod.A,
        source: VariablesSettingsSource.Draft,
        version: undefined,
        editable: true,
        methodCDescription: undefined,
        freeTextLabel: { en: 'What else?' },
        freeTextRequired: true,
      });
      expect(formModel.findOne).toHaveBeenCalledWith({ openDraftOf: 'GEMTEX' });
    });

    it('returns the info text of a Method A field and never one for Method C (FDPG-61)', async () => {
      answers({ variables: { freeTextInfo: { en: 'Name the waves too.' } } });
      await expect(service.getSettings('GEMTEX')).resolves.toEqual(
        expect.objectContaining({ freeTextInfo: { en: 'Name the waves too.' } }),
      );

      dataSourceConfigService.getByKey.mockResolvedValue({ key: 'DIFE', variableMethod: VariableMethod.C });
      answers({ variables: { freeTextInfo: { en: 'left from Method A' } } });
      const methodC = await service.getSettings('DIFE');
      expect(methodC.freeTextInfo).toBeUndefined();
    });

    it('falls back to the version that waits for Admin and says it cannot be changed', async () => {
      answers(null, { variables: { freeTextRequired: true }, state: FormDefinitionState.Pending });

      const settings = await service.getSettings('GEMTEX');

      expect([settings.source, settings.editable]).toEqual([VariablesSettingsSource.Pending, false]);
    });

    it('falls back to the newest released version and names its number', async () => {
      formModel.findOne.mockReturnValueOnce(lean(null)).mockReturnValueOnce(lean(null));
      formModel.findOne.mockReturnValueOnce(sorted({ version: 3, variables: { freeTextRequired: false } }));

      const settings = await service.getSettings('GEMTEX');

      expect([settings.source, settings.version, settings.editable]).toEqual([
        VariablesSettingsSource.Released,
        3,
        true,
      ]);
    });

    it('says a data source without any form has nothing stored yet', async () => {
      formModel.findOne.mockReturnValueOnce(lean(null)).mockReturnValueOnce(lean(null));
      formModel.findOne.mockReturnValueOnce(sorted(null));

      await expect(service.getSettings('GEMTEX')).resolves.toEqual(
        expect.objectContaining({ source: VariablesSettingsSource.None, freeTextRequired: false }),
      );
    });

    it('answers 404 for a key that belongs to no data source', async () => {
      dataSourceConfigService.getByKey.mockRejectedValue(new NotFoundException());
      await expect(service.getSettings('NOPE')).rejects.toThrow(NotFoundException);
      expect(formModel.findOne).not.toHaveBeenCalled();
    });
  });

  describe('saveSettings', () => {
    const saved = (variables: Record<string, unknown>) =>
      formModel.findOneAndUpdate.mockReturnValue(chained({ variables }));

    it('writes the label and the switch of a Method A data source into its draft', async () => {
      answers({ _id: 'draft' });
      saved({ freeTextLabel: { en: 'What else?' }, freeTextRequired: true });

      const result = await service.saveSettings(
        'GEMTEX',
        { freeTextLabel: { en: ' What else? ', de: '  ' }, freeTextRequired: true },
        USER,
      );

      expect(formModel.findOneAndUpdate).toHaveBeenCalledWith(
        { openDraftOf: 'GEMTEX' },
        expect.objectContaining({
          $set: {
            variables: { freeTextLabel: { de: undefined, en: 'What else?' }, freeTextRequired: true },
            updatedBy: 'dsadmin-gemtex',
          },
        }),
        expect.objectContaining({ upsert: true }),
      );
      expect(result.source).toBe(VariablesSettingsSource.Draft);
    });

    it('writes the trimmed info text of a Method A field, and none when both languages are blank (FDPG-61)', async () => {
      answers({ _id: 'draft' });
      saved({});

      await service.saveSettings('GEMTEX', { freeTextInfo: { de: ' Auch die Wellen ', en: ' ' } }, USER);
      expect(formModel.findOneAndUpdate.mock.calls[0][1].$set.variables.freeTextInfo).toEqual({
        de: 'Auch die Wellen',
        en: undefined,
      });

      answers({ _id: 'draft' });
      await service.saveSettings('GEMTEX', { freeTextInfo: { de: ' ', en: '' } }, USER);
      expect(formModel.findOneAndUpdate.mock.calls[1][1].$set.variables.freeTextInfo).toBeUndefined();
    });

    it('keeps only the description for a Method C data source, whose answer is always required', async () => {
      dataSourceConfigService.getByKey.mockResolvedValue({ key: 'DIFE', variableMethod: VariableMethod.C });
      answers({ _id: 'draft' });
      saved({ methodCDescription: DESCRIPTION });

      await service.saveSettings(
        'DIFE',
        {
          methodCDescription: DESCRIPTION,
          freeTextLabel: { en: 'ignored' },
          freeTextInfo: { en: 'ignored' },
          freeTextRequired: true,
        },
        USER,
      );

      expect(formModel.findOneAndUpdate.mock.calls[0][1].$set.variables).toEqual({
        methodCDescription: DESCRIPTION,
        freeTextRequired: true,
      });
    });

    it('drops a Method C description a Method A data source sends', async () => {
      answers({ _id: 'draft' });
      saved({});

      await service.saveSettings('GEMTEX', { methodCDescription: DESCRIPTION }, USER);

      expect(formModel.findOneAndUpdate.mock.calls[0][1].$set.variables).toEqual({
        freeTextLabel: undefined,
        freeTextRequired: false,
      });
    });

    it('saves an empty description without complaint, because a half-written draft is normal', async () => {
      dataSourceConfigService.getByKey.mockResolvedValue({ key: 'DIFE', variableMethod: VariableMethod.C });
      answers({ _id: 'draft' });
      saved({});

      await expect(service.saveSettings('DIFE', { methodCDescription: { de: ' ', en: '' } }, USER)).resolves.toEqual(
        expect.objectContaining({ freeTextRequired: true }),
      );
    });

    it('creates the draft from the newest released version, so its questions are not lost', async () => {
      formModel.findOne.mockReturnValueOnce(lean(null));
      formModel.findOne.mockReturnValueOnce(
        sorted({ version: 2, basicFields: [{ key: 'keywords', enabled: true, required: false }], elements: ['one'] }),
      );
      saved({ freeTextRequired: true });

      await service.saveSettings('GEMTEX', { freeTextRequired: true }, USER);

      expect(formModel.findOneAndUpdate.mock.calls[0][1].$setOnInsert).toEqual({
        dataSourceKey: 'GEMTEX',
        openDraftOf: 'GEMTEX',
        state: FormDefinitionState.Draft,
        basedOnVersion: 2,
        basicFields: [{ key: 'keywords', enabled: true, required: false }],
        elements: ['one'],
      });
    });

    it('gives a first draft the standard basic fields, so it can be released on its own', async () => {
      formModel.findOne.mockReturnValueOnce(lean(null));
      formModel.findOne.mockReturnValueOnce(sorted(null));
      saved({ freeTextRequired: true });

      await service.saveSettings('GEMTEX', { freeTextRequired: true }, USER);

      const inserted = formModel.findOneAndUpdate.mock.calls[0][1].$setOnInsert;
      expect(inserted.basedOnVersion).toBeUndefined();
      expect(inserted.elements).toEqual([]);
      expect(inserted.basicFields).toEqual(normalizeBasicFields([]));
      expect(inserted.basicFields.length).toBeGreaterThan(0);
    });

    it('refuses to save while a form version waits for Admin', async () => {
      answers(null);
      formModel.exists.mockResolvedValue({ _id: 'pending' });

      await expect(service.saveSettings('GEMTEX', { freeTextRequired: true }, USER)).rejects.toThrow(ConflictException);
      expect(formModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('saves into a sent-back version, which is the open draft again', async () => {
      answers({ _id: 'sent-back' });
      saved({ freeTextRequired: false });

      await service.saveSettings('GEMTEX', {}, USER);

      expect(formModel.exists).not.toHaveBeenCalled();
      expect(formModel.findOneAndUpdate).toHaveBeenCalled();
    });
  });

  describe('checkText', () => {
    const part = (variableText?: string) => ({ key: 'GEMTEX', formVersion: 1, variableText });

    it('trims the answer and reads nothing while the application is only saved', async () => {
      await expect(service.checkText(part('  Blood counts  '), false)).resolves.toBe('Blood counts');
      expect(formModel.findOne).not.toHaveBeenCalled();
      expect(dataSourceConfigService.findByKey).not.toHaveBeenCalled();
    });

    it('turns a blank answer into none', async () => {
      await expect(service.checkText(part('   '), false)).resolves.toBeUndefined();
    });

    it('refuses an answer over the long-text limit on every save', async () => {
      const error = await service
        .checkText(part('x'.repeat(FREE_TEXT_MAX_LENGTH + 1)), false)
        .catch((caught) => caught);

      expect(error).toBeInstanceOf(BadRequestException);
      expect(error.getResponse()).toEqual(
        expect.objectContaining({
          problems: [
            {
              code: VariableTextErrorCode.TooLong,
              fieldId: VARIABLE_TEXT_FIELD_ID,
              params: { limit: FREE_TEXT_MAX_LENGTH },
            },
          ],
        }),
      );
    });

    it('takes an answer of exactly the limit', async () => {
      const text = 'x'.repeat(FREE_TEXT_MAX_LENGTH);
      await expect(service.checkText(part(text), true)).resolves.toBe(text);
    });

    it('needs an answer at the hand-in of a Method C application', async () => {
      dataSourceConfigService.findByKey.mockResolvedValue({ key: 'DIFE', variableMethod: VariableMethod.C });

      const error = await service.checkText({ key: 'DIFE', formVersion: 1 }, true).catch((caught) => caught);

      expect(error.getResponse()).toEqual(
        expect.objectContaining({
          problems: [{ code: VariableTextErrorCode.Missing, fieldId: VARIABLE_TEXT_FIELD_ID }],
        }),
      );
      expect(formModel.findOne).not.toHaveBeenCalled();
    });

    it('needs an answer at the hand-in when the form version of a Method A data source asks for it', async () => {
      dataSourceConfigService.findByKey.mockResolvedValue({ key: 'GEMTEX', variableMethod: VariableMethod.A });
      answers({ variables: { freeTextRequired: true } });

      await expect(service.checkText(part(), true)).rejects.toThrow(BadRequestException);
      expect(formModel.findOne).toHaveBeenCalledWith(
        { dataSourceKey: 'GEMTEX', state: FormDefinitionState.Released, version: 1 },
        { variables: 1 },
      );
    });

    it('lets a Method A application be handed in without an answer while the version does not ask for it', async () => {
      dataSourceConfigService.findByKey.mockResolvedValue({ key: 'GEMTEX', variableMethod: VariableMethod.A });
      answers({ variables: { freeTextRequired: false } });

      await expect(service.checkText(part(), true)).resolves.toBeUndefined();
    });

    it('reads nothing at the hand-in when the researcher has written an answer', async () => {
      await expect(service.checkText(part('Blood counts'), true)).resolves.toBe('Blood counts');
      expect(dataSourceConfigService.findByKey).not.toHaveBeenCalled();
    });
  });

  describe('the routes', () => {
    test.each([['getSettings'], ['saveSettings']])(
      'run %s through the data-source access guard for a DataSourceAdmin with the key and for Admin',
      (name) => {
        const method = VariablesSettingsController.prototype[name];
        expect(Reflect.getMetadata(ROLES_KEY, method)).toEqual([Role.DataSourceAdmin, Role.Admin]);
        expect(Reflect.getMetadata(GUARDS_METADATA, method)).toContain(DataSourceAccessGuard);
      },
    );

    it('passes the key, the body and the user on', async () => {
      const controller = new VariablesSettingsController(service);
      answers({ _id: 'draft' });
      formModel.findOneAndUpdate.mockReturnValue(chained({ variables: { freeTextRequired: true } }));

      const result = await controller.saveSettings('GEMTEX', { freeTextRequired: true }, { user: USER } as never);

      expect(result.freeTextRequired).toBe(true);
      expect(formModel.findOneAndUpdate.mock.calls[0][1].$set.updatedBy).toBe('dsadmin-gemtex');
    });
  });
});
