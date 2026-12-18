import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { mongo } from 'mongoose';
import { DataSourceAccessGuard } from 'src/modules/auth/guards/data-source-access.guard';
import { ConfigReleaseKind } from 'src/modules/config-release/enum/config-release.enum';
import { ConfigRelease } from 'src/modules/config-release/schema/config-release.schema';
import { ROLES_KEY } from 'src/shared/decorators/role.decorator';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { FormDefinitionState } from '../enum/form-definition.enum';
import { FormDefinitionController } from '../form-definition.controller';
import { FormVersionService } from '../form-version.service';

const FORM_ID = '65c000000000000000000001';
const USER = { userId: 'dsadmin-gemtex', fullName: 'Dana Source' } as IRequestUser;
const NOTE = { en: 'A new question on page 6' };

const draft = (overrides: Record<string, unknown> = {}) => ({
  _id: FORM_ID,
  dataSourceKey: 'GEMTEX',
  state: FormDefinitionState.Draft,
  openDraftOf: 'GEMTEX',
  basicFields: [],
  elements: [],
  variables: {},
  ...overrides,
});

const releaseRequest = (overrides: Partial<ConfigRelease> = {}) =>
  ({
    _id: '65a000000000000000000001',
    dataSourceKey: 'GEMTEX',
    kind: ConfigReleaseKind.FormVersion,
    targetId: FORM_ID,
    ...overrides,
  }) as ConfigRelease;

describe('FormVersionService', () => {
  const lean = (result: unknown) => ({ lean: jest.fn().mockResolvedValue(result) });
  const chained = (result: unknown) => ({ exec: jest.fn().mockResolvedValue(result) });

  const formModel = {
    find: jest.fn(),
    findOne: jest.fn(),
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn(),
    aggregate: jest.fn(),
  };
  const formDefinitionService = { validateDraft: jest.fn() };
  const configReleaseService = { create: jest.fn(), deleteById: jest.fn() };
  const service = new FormVersionService(
    formModel as never,
    formDefinitionService as never,
    configReleaseService as never,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    formModel.aggregate.mockResolvedValue([]);
    formDefinitionService.validateDraft.mockResolvedValue({ errors: [], warnings: [] });
  });

  describe('requestRelease', () => {
    it('needs a change note in one language', async () => {
      await expect(service.requestRelease('GEMTEX', { changeNote: { de: ' ' } }, USER)).rejects.toThrow(
        BadRequestException,
      );
      expect(formModel.findOne).not.toHaveBeenCalled();
    });

    it('answers 404 while the data source has no draft', async () => {
      formModel.findOne.mockReturnValue(lean(null));
      await expect(service.requestRelease('gemtex', { changeNote: NOTE }, USER)).rejects.toThrow(NotFoundException);
      expect(formModel.findOne).toHaveBeenCalledWith({ openDraftOf: 'GEMTEX' });
    });

    it('refuses a draft the check found errors in; warnings do not block', async () => {
      formModel.findOne.mockReturnValue(lean(draft()));
      formDefinitionService.validateDraft.mockResolvedValue({
        errors: [{ code: 'NO_LABEL' }],
        warnings: [],
      });

      await expect(service.requestRelease('GEMTEX', { changeNote: NOTE }, USER)).rejects.toThrow('Blocked');
      expect(configReleaseService.create).not.toHaveBeenCalled();
    });

    it('lets a sent-back draft be requested again without a new change to it', async () => {
      formModel.findOne.mockReturnValue(lean(draft({ state: FormDefinitionState.SentBack })));
      configReleaseService.create.mockResolvedValue({ _id: 'request' });
      formModel.findOneAndUpdate.mockReturnValue(chained(draft({ state: FormDefinitionState.Pending })));

      const result = await service.requestRelease('GEMTEX', { changeNote: NOTE }, USER);

      expect(result.state).toBe(FormDefinitionState.Pending);
    });

    it('makes the draft wait, clears openDraftOf and creates the request', async () => {
      formModel.findOne.mockReturnValue(lean(draft()));
      configReleaseService.create.mockResolvedValue({ _id: 'request' });
      formModel.findOneAndUpdate.mockReturnValue(chained(draft({ state: FormDefinitionState.Pending })));

      await service.requestRelease('GEMTEX', { changeNote: { en: ' note ', de: '' } }, USER);

      expect(configReleaseService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          dataSourceKey: 'GEMTEX',
          kind: ConfigReleaseKind.FormVersion,
          targetId: FORM_ID,
          requestedBy: 'dsadmin-gemtex',
          requestedByName: 'Dana Source',
        }),
      );
      const [filter, update] = formModel.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({ _id: FORM_ID, openDraftOf: 'GEMTEX', state: { $in: expect.any(Array) } });
      expect(update.$unset).toEqual({ openDraftOf: 1 });
      expect(update.$set.changeNote).toEqual({ de: undefined, en: 'note' });
    });

    it('takes the request back when the draft changed in the meantime', async () => {
      formModel.findOne.mockReturnValue(lean(draft()));
      configReleaseService.create.mockResolvedValue({ _id: 'request' });
      formModel.findOneAndUpdate.mockReturnValue(chained(null));

      await expect(service.requestRelease('GEMTEX', { changeNote: NOTE }, USER)).rejects.toThrow(
        'changed in the meantime',
      );
      expect(configReleaseService.deleteById).toHaveBeenCalledWith('request');
    });

    it('refuses a form that is not editable', async () => {
      formModel.findOne.mockReturnValue(lean(draft({ state: FormDefinitionState.Released })));
      await expect(service.requestRelease('GEMTEX', { changeNote: NOTE }, USER)).rejects.toThrow(ConflictException);
    });
  });

  describe('release', () => {
    it('gives the first version the number 1', async () => {
      formModel.findOneAndUpdate.mockReturnValue(chained(draft({ state: FormDefinitionState.Released, version: 1 })));

      await expect(service.release(releaseRequest(), USER)).resolves.toBe(1);

      const [filter, update] = formModel.findOneAndUpdate.mock.calls[0];
      expect(filter).toEqual({ _id: FORM_ID, dataSourceKey: 'GEMTEX', state: FormDefinitionState.Pending });
      expect(update.$set).toEqual(expect.objectContaining({ state: FormDefinitionState.Released, version: 1 }));
    });

    it('counts on from the highest version the data source has', async () => {
      formModel.aggregate.mockResolvedValue([{ _id: 'GEMTEX', version: 3 }]);
      formModel.findOneAndUpdate.mockReturnValue(chained(draft({ version: 4 })));

      await expect(service.release(releaseRequest(), USER)).resolves.toBe(4);
    });

    it('refuses a form that is no longer waiting', async () => {
      formModel.findOneAndUpdate.mockReturnValue(chained(null));
      await expect(service.release(releaseRequest(), USER)).rejects.toThrow('not waiting for release');
    });

    it('turns the unique index refusal of a concurrent release into 409', async () => {
      formModel.findOneAndUpdate.mockReturnValue({
        exec: jest.fn().mockRejectedValue(new mongo.MongoServerError({ code: 11000, message: 'E11000' })),
      });

      await expect(service.release(releaseRequest(), USER)).rejects.toThrow('given out in the meantime');
    });
  });

  describe('sendBack', () => {
    it('makes the same document editable again', async () => {
      formModel.updateOne.mockResolvedValue({ modifiedCount: 1 });

      await service.sendBack(releaseRequest());

      expect(formModel.updateOne).toHaveBeenCalledWith(
        { _id: FORM_ID, dataSourceKey: 'GEMTEX', state: FormDefinitionState.Pending },
        { $set: { state: FormDefinitionState.SentBack, openDraftOf: 'GEMTEX' } },
      );
    });

    it('leaves a newer draft the open one when the data source started one', async () => {
      formModel.updateOne
        .mockRejectedValueOnce(new mongo.MongoServerError({ code: 11000, message: 'E11000' }))
        .mockResolvedValueOnce({ modifiedCount: 1 });

      await service.sendBack(releaseRequest());

      expect(formModel.updateOne).toHaveBeenLastCalledWith(expect.anything(), {
        $set: { state: FormDefinitionState.SentBack },
      });
    });

    it('refuses a form that is no longer waiting instead of leaving it without an open draft', async () => {
      formModel.updateOne.mockResolvedValue({ matchedCount: 0, modifiedCount: 0 });

      await expect(service.sendBack(releaseRequest())).rejects.toThrow(ConflictException);
    });

    it('refuses when the retry after the unique index refusal finds nothing waiting', async () => {
      formModel.updateOne
        .mockRejectedValueOnce(new mongo.MongoServerError({ code: 11000, message: 'E11000' }))
        .mockResolvedValueOnce({ matchedCount: 0, modifiedCount: 0 });

      await expect(service.sendBack(releaseRequest())).rejects.toThrow('not waiting for release');
    });

    it('passes on any other database error', async () => {
      formModel.updateOne.mockRejectedValue(new Error('down'));
      await expect(service.sendBack(releaseRequest())).rejects.toThrow('down');
    });
  });

  describe('findNextVersions and findTarget', () => {
    it('answers 1 for a data source that has released nothing', async () => {
      await expect(service.findNextVersions(['GEMTEX', 'GEMTEX'])).resolves.toEqual(new Map([['GEMTEX', 1]]));
    });

    it('asks the database for nothing without a key', async () => {
      await expect(service.findNextVersions([])).resolves.toEqual(new Map());
      expect(formModel.aggregate).not.toHaveBeenCalled();
    });

    it('answers nothing for a form version that is gone', async () => {
      formModel.findById.mockReturnValue(lean(null));
      await expect(service.findTarget(releaseRequest())).resolves.toBeUndefined();
    });

    it('answers the form version a request points at', async () => {
      formModel.findById.mockReturnValue(lean(draft({ state: FormDefinitionState.Pending })));
      await expect(service.findTarget(releaseRequest())).resolves.toEqual(
        expect.objectContaining({ _id: FORM_ID, state: FormDefinitionState.Pending }),
      );
    });
  });

  describe('findExistingTargets', () => {
    it('asks once for the ids that can name a document, and leaves the others out', async () => {
      const other = '65c000000000000000000002';
      formModel.find.mockReturnValue(lean([{ _id: FORM_ID }]));

      await expect(service.findExistingTargets([FORM_ID, FORM_ID, other, 'form-1'])).resolves.toEqual(
        new Set([FORM_ID]),
      );
      expect(formModel.find).toHaveBeenCalledTimes(1);
      expect(formModel.find).toHaveBeenCalledWith({ _id: { $in: [FORM_ID, other] } }, { _id: 1 });
    });

    it('asks the database for nothing when no id can name a document', async () => {
      await expect(service.findExistingTargets(['form-1'])).resolves.toEqual(new Set());
      expect(formModel.find).not.toHaveBeenCalled();
    });
  });

  describe('the route of "Request release"', () => {
    it('runs through the data-source access guard for a DataSourceAdmin with the key and for Admin', () => {
      const method = FormDefinitionController.prototype.requestRelease;
      expect(Reflect.getMetadata(ROLES_KEY, method)).toEqual([Role.DataSourceAdmin, Role.Admin]);
      expect(Reflect.getMetadata(GUARDS_METADATA, method)).toContain(DataSourceAccessGuard);
    });

    it('passes the key, the change note and the user on', async () => {
      const controller = new FormDefinitionController(null as never, service);
      formModel.findOne.mockReturnValue(lean(draft()));
      configReleaseService.create.mockResolvedValue({ _id: 'request' });
      formModel.findOneAndUpdate.mockReturnValue(chained(draft({ state: FormDefinitionState.Pending })));

      const result = await controller.requestRelease('GEMTEX', { changeNote: NOTE }, { user: USER } as never);

      expect(result.state).toBe(FormDefinitionState.Pending);
    });
  });
});
