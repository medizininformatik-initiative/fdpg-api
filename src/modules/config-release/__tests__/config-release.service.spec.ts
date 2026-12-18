import { BadRequestException, ConflictException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { mongo } from 'mongoose';
import { FormDefinitionState } from 'src/modules/form-definition/enum/form-definition.enum';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { ConfigReleaseService } from '../config-release.service';
import { ConfigReleaseKind, ConfigReleaseStatus } from '../enum/config-release.enum';

const ID = '65a000000000000000000001';
const FILE_ID = '65b000000000000000000001';

const admin = { userId: 'admin-fdpg', fullName: 'Ada Admin', singleKnownRole: Role.Admin } as IRequestUser;
const dsAdmin = {
  userId: 'dsadmin-gemtex',
  singleKnownRole: Role.DataSourceAdmin,
  dataSourceKeys: ['GEMTEX'],
} as IRequestUser;

const request = (overrides: Record<string, unknown> = {}) => ({
  _id: ID,
  dataSourceKey: 'GEMTEX',
  kind: ConfigReleaseKind.FormVersion,
  targetId: 'form-1',
  status: ConfigReleaseStatus.Pending,
  requestedBy: 'dsadmin-gemtex',
  requestedAt: new Date('2026-12-12T08:00:00Z'),
  ...overrides,
});

const waveFile = (overrides: Record<string, unknown> = {}) => ({
  _id: FILE_ID,
  readable: true,
  wave: '2024',
  version: '1.0.0',
  fileName: 'panel.json',
  fileSize: 100,
  uploadedAt: new Date('2026-12-10T10:00:00Z'),
  problems: [],
  summary: { variables: 5, level1: 1, level2: 1, questionnaires: [], errorCount: 0, warningCount: 0 },
  ...overrides,
});

/** What the partial unique index on `{dataSourceKey, kind, wave}` throws for a second pending request. */
const alreadyPending = () => new mongo.MongoServerError({ code: 11000, message: 'E11000' });

const formTarget = (state: FormDefinitionState) => ({ _id: 'form-1', state });

describe('ConfigReleaseService', () => {
  const query = (result: unknown) => ({
    sort: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockResolvedValue(result),
  });
  const chained = (result: unknown) => ({ exec: jest.fn().mockResolvedValue(result) });

  const releaseModel = {
    find: jest.fn(),
    findById: jest.fn(),
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn(),
    deleteOne: jest.fn(),
    create: jest.fn(),
  };
  const waveFileModel = { find: jest.fn() };
  const formVersionService = {
    release: jest.fn(),
    sendBack: jest.fn(),
    findTarget: jest.fn(),
    findNextVersions: jest.fn(),
    findExistingTargets: jest.fn(),
  };
  const configTemplateService = {
    release: jest.fn(),
    findTarget: jest.fn(),
    findByIds: jest.fn(),
    findNextVersions: jest.fn(),
  };
  const service = new ConfigReleaseService(
    releaseModel as never,
    waveFileModel as never,
    formVersionService as never,
    configTemplateService as never,
  );

  /** The list and the review read the targets; by default the form document is there and no wave file is. */
  const noTargets = () => {
    waveFileModel.find.mockReturnValue(query([]));
    formVersionService.findNextVersions.mockResolvedValue(new Map());
    formVersionService.findExistingTargets.mockResolvedValue(new Set(['form-1']));
    configTemplateService.findNextVersions.mockResolvedValue(new Map());
    configTemplateService.findByIds.mockResolvedValue(new Map());
    configTemplateService.findTarget.mockResolvedValue(undefined);
  };

  beforeEach(() => {
    jest.resetAllMocks();
    noTargets();
  });

  describe('findAll', () => {
    it('filters by status and by the upper-case key, oldest first', async () => {
      releaseModel.find.mockReturnValue(query([request()]));
      const result = await service.findAll({ status: ConfigReleaseStatus.Pending, source: ' gemtex ' }, admin);
      expect(releaseModel.find).toHaveBeenCalledWith({
        status: ConfigReleaseStatus.Pending,
        dataSourceKey: 'GEMTEX',
      });
      expect(result[0]._id).toBe(ID);
    });

    it('lists every request for Admin without a filter', async () => {
      releaseModel.find.mockReturnValue(query([]));
      await service.findAll({}, admin);
      expect(releaseModel.find).toHaveBeenCalledWith({});
    });

    it('gives a DataSourceAdmin the requests of its own data sources only', async () => {
      releaseModel.find.mockReturnValue(query([]));
      await service.findAll({}, dsAdmin);
      expect(releaseModel.find).toHaveBeenCalledWith({ dataSourceKey: { $in: ['GEMTEX'] } });
    });

    it('answers 403 when a DataSourceAdmin asks for another data source', async () => {
      await expect(service.findAll({ source: 'RKI_PANEL' }, dsAdmin)).rejects.toThrow(ForbiddenException);
      expect(releaseModel.find).not.toHaveBeenCalled();
    });

    it('answers nothing for a DataSourceAdmin without a key, without asking the database', async () => {
      await expect(service.findAll({}, { ...dsAdmin, dataSourceKeys: [] })).resolves.toEqual([]);
      expect(releaseModel.find).not.toHaveBeenCalled();
    });

    it('refuses MII for every role', async () => {
      await expect(service.findAll({ source: 'mii' }, admin)).rejects.toThrow(ForbiddenException);
    });

    it('marks the next version of a pending form version and the wave file of a wave request', async () => {
      releaseModel.find.mockReturnValue(
        query([request(), request({ _id: 'r2', kind: ConfigReleaseKind.WaveFile, targetId: FILE_ID })]),
      );
      formVersionService.findNextVersions.mockResolvedValue(new Map([['GEMTEX', 4]]));
      waveFileModel.find.mockReturnValue(query([waveFile()]));

      const [form, wave] = await service.findAll({}, admin);

      expect(form.nextVersion).toBe(4);
      expect([wave.targetVersion, wave.targetName, wave.targetVariables, wave.blocked]).toEqual([
        '1.0.0',
        'panel.json',
        5,
        undefined,
      ]);
    });

    it('marks a wave file whose check failed as blocked, and a target that is gone as missing', async () => {
      releaseModel.find.mockReturnValue(
        query([
          request({ kind: ConfigReleaseKind.WaveFile, targetId: FILE_ID }),
          request({ _id: 'r2', kind: ConfigReleaseKind.WaveFile, targetId: '65b000000000000000000002' }),
        ]),
      );
      waveFileModel.find.mockReturnValue(query([waveFile({ summary: { ...waveFile().summary, errorCount: 2 } })]));

      const [blocked, gone] = await service.findAll({}, admin);

      expect(blocked.blocked).toBe(true);
      expect(gone.targetMissing).toBe(true);
    });

    it('marks a form version whose document is gone and enriches the healthy row beside it', async () => {
      releaseModel.find.mockReturnValue(query([request(), request({ _id: 'r2', targetId: 'form-9' })]));
      formVersionService.findNextVersions.mockResolvedValue(new Map([['GEMTEX', 4]]));

      const [healthy, gone] = await service.findAll({}, admin);

      expect(formVersionService.findExistingTargets).toHaveBeenCalledTimes(1);
      expect(formVersionService.findExistingTargets).toHaveBeenCalledWith(['form-1', 'form-9']);
      expect([healthy.targetMissing, healthy.nextVersion]).toEqual([undefined, 4]);
      expect([gone.targetMissing, gone.nextVersion]).toEqual([true, 4]);
    });

    it('marks a decided form version whose document is gone as replaced, without deleting it', async () => {
      releaseModel.find.mockReturnValue(
        query([request({ status: ConfigReleaseStatus.Released, targetId: 'form-9', releasedVersion: 3 })]),
      );

      const [replaced] = await service.findAll({}, admin);

      expect([replaced.targetMissing, replaced.nextVersion]).toEqual([true, undefined]);
      expect(releaseModel.deleteOne).not.toHaveBeenCalled();
    });
  });

  describe('findById', () => {
    it('answers 404 for an id that is not an object id, without asking the database', async () => {
      await expect(service.findById('nope', admin)).rejects.toThrow(NotFoundException);
      expect(releaseModel.findById).not.toHaveBeenCalled();
    });

    it('answers 404 for an unknown id', async () => {
      releaseModel.findById.mockReturnValue(query(null));
      await expect(service.findById(ID, admin)).rejects.toThrow(NotFoundException);
    });

    it('answers 403 for a DataSourceAdmin of another data source', async () => {
      releaseModel.findById.mockReturnValue(query(request({ dataSourceKey: 'RKI_PANEL' })));
      await expect(service.findById(ID, dsAdmin)).rejects.toThrow(ForbiddenException);
    });

    it('adds the form version of a FORM_VERSION request', async () => {
      releaseModel.findById.mockReturnValue(query(request()));
      formVersionService.findTarget.mockResolvedValue({ _id: 'form-1', version: undefined });

      const detail = await service.findById(ID, admin);

      expect(detail.formVersion).toEqual({ _id: 'form-1', version: undefined });
      expect(detail.waveFile).toBeUndefined();
    });

    it('marks a FORM_VERSION request whose document is gone', async () => {
      releaseModel.findById.mockReturnValue(query(request({ targetId: 'form-9' })));
      formVersionService.findTarget.mockResolvedValue(undefined);

      const detail = await service.findById(ID, admin);

      expect(detail.targetMissing).toBe(true);
      expect(detail.formVersion).toBeUndefined();
    });

    it('adds the check report of a WAVE_FILE request', async () => {
      releaseModel.findById.mockReturnValue(query(request({ kind: ConfigReleaseKind.WaveFile, targetId: FILE_ID })));
      waveFileModel.find.mockReturnValue(query([waveFile({ problems: [{ level: 'ERROR', code: 'NO_VERSION' }] })]));

      const detail = await service.findById(ID, admin);

      expect(detail.waveFile?.fileName).toBe('panel.json');
      expect(detail.waveFile?.summary.errors).toBe(0);
      expect(detail.waveFile?.problems).toEqual([
        { level: 'ERROR', code: 'NO_VERSION', path: undefined, variable: undefined, params: undefined },
      ]);
    });
  });

  describe('create', () => {
    it('stores a pending request with the trimmed change note', async () => {
      releaseModel.create.mockResolvedValue({ toObject: () => request() });

      await service.create({
        dataSourceKey: ' gemtex ',
        kind: ConfigReleaseKind.FormVersion,
        targetId: 'form-1',
        changeNote: { de: ' Neue Frage ', en: '  ' },
        requestedBy: 'dsadmin-gemtex',
      });

      expect(releaseModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          dataSourceKey: 'GEMTEX',
          status: ConfigReleaseStatus.Pending,
          changeNote: { de: 'Neue Frage', en: undefined },
        }),
      );
    });

    it("stores the requester's name beside the user id, and gives both back (S11)", async () => {
      releaseModel.create.mockResolvedValue({ toObject: () => request({ requestedByName: 'Dana Source' }) });

      const result = await service.create({
        dataSourceKey: 'GEMTEX',
        kind: ConfigReleaseKind.FormVersion,
        targetId: 'form-1',
        requestedBy: 'dsadmin-gemtex',
        requestedByName: ' Dana Source ',
      });

      expect(releaseModel.create).toHaveBeenCalledWith(
        expect.objectContaining({ requestedBy: 'dsadmin-gemtex', requestedByName: 'Dana Source' }),
      );
      expect(result).toMatchObject({ requestedBy: 'dsadmin-gemtex', requestedByName: 'Dana Source' });
    });

    it('turns the index refusal into 409, in the words of the kind', async () => {
      releaseModel.create.mockRejectedValue(new mongo.MongoServerError({ code: 11000, message: 'E11000' }));

      await expect(
        service.create({
          dataSourceKey: 'RKI_PANEL',
          kind: ConfigReleaseKind.WaveFile,
          targetId: FILE_ID,
          requestedBy: 'dsadmin-rki',
        }),
      ).rejects.toThrow('A file of this wave is already waiting for release');
    });

    it('refuses MII', async () => {
      await expect(
        service.create({
          dataSourceKey: 'MII',
          kind: ConfigReleaseKind.FormVersion,
          targetId: 'form-1',
          requestedBy: 'admin-fdpg',
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(releaseModel.create).not.toHaveBeenCalled();
    });

    const formInput = {
      dataSourceKey: 'GEMTEX',
      kind: ConfigReleaseKind.FormVersion,
      targetId: 'form-2',
      requestedBy: 'dsadmin-gemtex',
    };

    it('drops a pending request whose draft was never handed over and stores the new one', async () => {
      releaseModel.create.mockRejectedValueOnce(alreadyPending()).mockResolvedValueOnce({ toObject: () => request() });
      releaseModel.findOne.mockReturnValue(query(request()));
      formVersionService.findTarget.mockResolvedValue(formTarget(FormDefinitionState.Draft));

      await expect(service.create(formInput)).resolves.toEqual(request());

      expect(releaseModel.findOne).toHaveBeenCalledWith({
        dataSourceKey: 'GEMTEX',
        kind: ConfigReleaseKind.FormVersion,
        status: ConfigReleaseStatus.Pending,
      });
      expect(releaseModel.deleteOne).toHaveBeenCalledWith({ _id: ID });
      expect(releaseModel.create).toHaveBeenCalledTimes(2);
    });

    it('keeps a pending request whose form version is waiting and answers 409', async () => {
      releaseModel.create.mockRejectedValue(alreadyPending());
      releaseModel.findOne.mockReturnValue(query(request()));
      formVersionService.findTarget.mockResolvedValue(formTarget(FormDefinitionState.Pending));

      await expect(service.create(formInput)).rejects.toThrow('already waiting for release');

      expect(releaseModel.deleteOne).not.toHaveBeenCalled();
      expect(releaseModel.create).toHaveBeenCalledTimes(1);
    });

    it('drops a pending request whose form version is gone and stores the new one', async () => {
      releaseModel.create.mockRejectedValueOnce(alreadyPending()).mockResolvedValueOnce({ toObject: () => request() });
      releaseModel.findOne.mockReturnValue(query(request()));
      formVersionService.findTarget.mockResolvedValue(undefined);

      await expect(service.create(formInput)).resolves.toEqual(request());

      expect(releaseModel.deleteOne).toHaveBeenCalledWith({ _id: ID });
      expect(releaseModel.create).toHaveBeenCalledTimes(2);
    });

    // A template request whose template is gone can never be decided, so it must not keep the data source
    // from asking again once it has uploaded a new file.
    it('drops a pending request whose template is gone and stores the new one', async () => {
      const templateRequest = { ...request(), kind: ConfigReleaseKind.Template };
      releaseModel.create
        .mockRejectedValueOnce(alreadyPending())
        .mockResolvedValueOnce({ toObject: () => templateRequest });
      releaseModel.findOne.mockReturnValue(query(templateRequest));
      configTemplateService.findTarget.mockResolvedValue(undefined);

      await expect(
        service.create({
          dataSourceKey: 'GEMTEX',
          kind: ConfigReleaseKind.Template,
          targetId: FILE_ID,
          requestedBy: 'dsadmin-gemtex',
        }),
      ).resolves.toEqual(templateRequest);

      expect(releaseModel.deleteOne).toHaveBeenCalledWith({ _id: ID });
    });

    it('keeps a pending request whose template is still there', async () => {
      const templateRequest = { ...request(), kind: ConfigReleaseKind.Template };
      releaseModel.create.mockRejectedValue(alreadyPending());
      releaseModel.findOne.mockReturnValue(query(templateRequest));
      configTemplateService.findTarget.mockResolvedValue({ _id: FILE_ID });

      await expect(
        service.create({
          dataSourceKey: 'GEMTEX',
          kind: ConfigReleaseKind.Template,
          targetId: FILE_ID,
          requestedBy: 'dsadmin-gemtex',
        }),
      ).rejects.toThrow('already waiting for release');

      expect(releaseModel.deleteOne).not.toHaveBeenCalled();
    });

    it('looks for a request to drop among the pending ones only, so a decided one is never deleted', async () => {
      releaseModel.create.mockRejectedValue(alreadyPending());
      releaseModel.findOne.mockReturnValue(query(null));

      await expect(service.create(formInput)).rejects.toThrow('already waiting for release');

      expect(releaseModel.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ status: ConfigReleaseStatus.Pending }),
      );
      expect(formVersionService.findTarget).not.toHaveBeenCalled();
      expect(releaseModel.deleteOne).not.toHaveBeenCalled();
    });

    it('answers 409 without trying a third time when the retry is refused as well', async () => {
      releaseModel.create.mockRejectedValue(alreadyPending());
      releaseModel.findOne.mockReturnValue(query(request()));
      formVersionService.findTarget.mockResolvedValue(formTarget(FormDefinitionState.SentBack));

      await expect(service.create(formInput)).rejects.toThrow('already waiting for release');

      expect(releaseModel.deleteOne).toHaveBeenCalledWith({ _id: ID });
      expect(releaseModel.create).toHaveBeenCalledTimes(2);
    });

    it('does not look for an orphan behind a refused wave file', async () => {
      releaseModel.create.mockRejectedValue(alreadyPending());

      await expect(
        service.create({
          dataSourceKey: 'RKI_PANEL',
          kind: ConfigReleaseKind.WaveFile,
          targetId: FILE_ID,
          wave: '2024',
          requestedBy: 'dsadmin-rki',
        }),
      ).rejects.toThrow('A file of this wave is already waiting for release');

      expect(releaseModel.findOne).not.toHaveBeenCalled();
      expect(formVersionService.findTarget).not.toHaveBeenCalled();
      expect(releaseModel.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('release', () => {
    const claim = (result: unknown) => releaseModel.findOneAndUpdate.mockReturnValue(chained(result));

    it('gives a form version its number and stores it on the request', async () => {
      releaseModel.findById
        .mockReturnValueOnce(query(request()))
        .mockReturnValueOnce(query(request({ status: ConfigReleaseStatus.Released, releasedVersion: 4 })));
      claim(request({ status: ConfigReleaseStatus.Released }));
      formVersionService.release.mockResolvedValue(4);
      formVersionService.findTarget.mockResolvedValue(undefined);

      const result = await service.release(ID, admin);

      expect(releaseModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: ID, status: ConfigReleaseStatus.Pending },
        expect.objectContaining({
          $set: expect.objectContaining({
            status: ConfigReleaseStatus.Released,
            decidedBy: 'admin-fdpg',
            decidedByName: 'Ada Admin',
          }),
        }),
        expect.anything(),
      );
      expect(releaseModel.updateOne).toHaveBeenCalledWith({ _id: ID }, { $set: { releasedVersion: 4 } });
      expect(result.releasedVersion).toBe(4);
    });

    it('keeps the release when the number cannot be stored', async () => {
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation();
      releaseModel.findById
        .mockReturnValueOnce(query(request()))
        .mockReturnValueOnce(query(request({ status: ConfigReleaseStatus.Released })));
      claim(request({ status: ConfigReleaseStatus.Released }));
      formVersionService.release.mockResolvedValue(4);
      formVersionService.findTarget.mockResolvedValue(undefined);
      releaseModel.updateOne.mockRejectedValue(new Error('write failed'));

      const result = await service.release(ID, admin);

      expect(result.status).toBe(ConfigReleaseStatus.Released);
      expect(releaseModel.updateOne).toHaveBeenCalledTimes(1);
      expect(releaseModel.updateOne).toHaveBeenCalledWith({ _id: ID }, { $set: { releasedVersion: 4 } });
      expect(releaseModel.deleteOne).not.toHaveBeenCalled();
      expect(logged).toHaveBeenCalled();
      logged.mockRestore();
    });

    it('refuses a request that is not pending', async () => {
      releaseModel.findById.mockReturnValue(query(request({ status: ConfigReleaseStatus.Released })));
      await expect(service.release(ID, admin)).rejects.toThrow(ConflictException);
      expect(releaseModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('refuses a second decision on a request another Admin has just taken', async () => {
      releaseModel.findById.mockReturnValue(query(request()));
      claim(null);
      await expect(service.release(ID, admin)).rejects.toThrow('already been decided');
      expect(formVersionService.release).not.toHaveBeenCalled();
    });

    it('refuses a wave file whose check found an error', async () => {
      releaseModel.findById.mockReturnValue(query(request({ kind: ConfigReleaseKind.WaveFile, targetId: FILE_ID })));
      waveFileModel.find.mockReturnValue(query([waveFile({ summary: { ...waveFile().summary, errorCount: 1 } })]));

      await expect(service.release(ID, admin)).rejects.toThrow('Blocked');
      expect(releaseModel.findOneAndUpdate).not.toHaveBeenCalled();
    });

    it('refuses a wave file that no longer exists', async () => {
      releaseModel.findById.mockReturnValue(query(request({ kind: ConfigReleaseKind.WaveFile, targetId: FILE_ID })));
      await expect(service.release(ID, admin)).rejects.toThrow('no longer exists');
    });

    it('leaves a wave file its own version and records no number', async () => {
      releaseModel.findById
        .mockReturnValueOnce(query(request({ kind: ConfigReleaseKind.WaveFile, targetId: FILE_ID })))
        .mockReturnValueOnce(query(request({ kind: ConfigReleaseKind.WaveFile, targetId: FILE_ID })));
      waveFileModel.find.mockReturnValue(query([waveFile()]));
      claim(request({ kind: ConfigReleaseKind.WaveFile, status: ConfigReleaseStatus.Released }));

      await service.release(ID, admin);

      expect(releaseModel.updateOne).not.toHaveBeenCalled();
    });

    it('lets the template module give the number and records it', async () => {
      releaseModel.findById
        .mockReturnValueOnce(query(request({ kind: ConfigReleaseKind.Template, targetId: 'tpl' })))
        .mockReturnValueOnce(query(request({ kind: ConfigReleaseKind.Template, targetId: 'tpl' })));
      claim(request({ kind: ConfigReleaseKind.Template, status: ConfigReleaseStatus.Released }));
      configTemplateService.findTarget.mockResolvedValue({ _id: 'tpl', fileName: 'variables.xlsx' });
      configTemplateService.release.mockResolvedValue(3);

      await service.release(ID, admin);

      expect(releaseModel.updateOne).toHaveBeenCalledWith({ _id: ID }, { $set: { releasedVersion: 3 } });
    });

    it('refuses to release a template that is no longer there', async () => {
      releaseModel.findById.mockReturnValue(query(request({ kind: ConfigReleaseKind.Template, targetId: 'tpl' })));
      configTemplateService.findTarget.mockResolvedValue(undefined);

      await expect(service.release(ID, admin)).rejects.toThrow(ConflictException);
      expect(configTemplateService.release).not.toHaveBeenCalled();
    });

    it('gives the claim back when the target cannot follow', async () => {
      releaseModel.findById.mockReturnValue(query(request()));
      claim(request({ status: ConfigReleaseStatus.Released }));
      formVersionService.release.mockRejectedValue(new ConflictException('not waiting'));
      formVersionService.findTarget.mockResolvedValue(formTarget(FormDefinitionState.Pending));

      await expect(service.release(ID, admin)).rejects.toThrow('not waiting');
      expect(releaseModel.updateOne).toHaveBeenCalledWith(
        { _id: ID },
        expect.objectContaining({ $set: { status: ConfigReleaseStatus.Pending } }),
      );
    });

    it('withdraws the request when the draft was never handed over', async () => {
      releaseModel.findById.mockReturnValue(query(request()));
      claim(request({ status: ConfigReleaseStatus.Released }));
      formVersionService.release.mockRejectedValue(new ConflictException('not waiting'));
      formVersionService.findTarget.mockResolvedValue(formTarget(FormDefinitionState.Draft));

      await expect(service.release(ID, admin)).rejects.toThrow('was withdrawn');
      expect(releaseModel.deleteOne).toHaveBeenCalledWith({ _id: ID });
      expect(releaseModel.updateOne).not.toHaveBeenCalled();
    });

    it('withdraws the request when the form version is gone', async () => {
      releaseModel.findById.mockReturnValue(query(request()));
      claim(request({ status: ConfigReleaseStatus.Released }));
      formVersionService.release.mockRejectedValue(new ConflictException('not waiting'));
      formVersionService.findTarget.mockResolvedValue(undefined);

      await expect(service.release(ID, admin)).rejects.toThrow('was withdrawn');
      expect(releaseModel.deleteOne).toHaveBeenCalledWith({ _id: ID });
      expect(releaseModel.updateOne).not.toHaveBeenCalled();
    });

    it('never withdraws a decided request whose target is gone, because it is refused before the claim', async () => {
      releaseModel.findById.mockReturnValue(query(request({ status: ConfigReleaseStatus.Released })));

      await expect(service.release(ID, admin)).rejects.toThrow('already been decided');
      expect(formVersionService.findTarget).not.toHaveBeenCalled();
      expect(releaseModel.deleteOne).not.toHaveBeenCalled();
    });

    it('gives the claim back and keeps the request when the form version is released', async () => {
      releaseModel.findById.mockReturnValue(query(request()));
      claim(request({ status: ConfigReleaseStatus.Released }));
      formVersionService.release.mockRejectedValue(new ConflictException('not waiting'));
      formVersionService.findTarget.mockResolvedValue(formTarget(FormDefinitionState.Released));

      await expect(service.release(ID, admin)).rejects.toThrow('not waiting');
      expect(releaseModel.deleteOne).not.toHaveBeenCalled();
      expect(releaseModel.updateOne).toHaveBeenCalledWith(
        { _id: ID },
        expect.objectContaining({ $set: { status: ConfigReleaseStatus.Pending } }),
      );
    });

    it('keeps a wave-file request whose file is gone instead of withdrawing it', async () => {
      releaseModel.findById.mockReturnValue(query(request({ kind: ConfigReleaseKind.WaveFile, targetId: FILE_ID })));

      await expect(service.release(ID, admin)).rejects.toThrow('no longer exists');
      expect(releaseModel.findOneAndUpdate).not.toHaveBeenCalled();
      expect(releaseModel.deleteOne).not.toHaveBeenCalled();
    });
  });

  describe('sendBack', () => {
    it('needs a reason', async () => {
      await expect(service.sendBack(ID, '   ', admin)).rejects.toThrow(BadRequestException);
      expect(releaseModel.findById).not.toHaveBeenCalled();
    });

    it('stores the reason and makes the form version editable again', async () => {
      releaseModel.findById
        .mockReturnValueOnce(query(request()))
        .mockReturnValueOnce(query(request({ status: ConfigReleaseStatus.SentBack, sendBackReason: 'Zu wenig' })));
      releaseModel.findOneAndUpdate.mockReturnValue(chained(request({ status: ConfigReleaseStatus.SentBack })));
      formVersionService.findTarget.mockResolvedValue(undefined);

      const result = await service.sendBack(ID, ' Zu wenig ', admin);

      expect(releaseModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: ID, status: ConfigReleaseStatus.Pending },
        expect.objectContaining({ $set: expect.objectContaining({ sendBackReason: 'Zu wenig' }) }),
        expect.anything(),
      );
      expect(formVersionService.sendBack).toHaveBeenCalled();
      expect(result.sendBackReason).toBe('Zu wenig');
    });

    it('keeps the number a release would have given, so the request still names its version', async () => {
      releaseModel.findById
        .mockReturnValueOnce(query(request()))
        .mockReturnValueOnce(
          query(request({ status: ConfigReleaseStatus.SentBack, sendBackReason: 'Zu wenig', sentBackVersion: 2 })),
        );
      releaseModel.findOneAndUpdate.mockReturnValue(chained(request({ status: ConfigReleaseStatus.SentBack })));
      formVersionService.findNextVersions.mockResolvedValue(new Map([['GEMTEX', 2]]));

      const result = await service.sendBack(ID, 'Zu wenig', admin);

      expect(formVersionService.findNextVersions).toHaveBeenCalledWith(['GEMTEX']);
      expect(releaseModel.findOneAndUpdate).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ $set: expect.objectContaining({ sentBackVersion: 2 }) }),
        expect.anything(),
      );
      expect(result.sentBackVersion).toBe(2);
    });

    it('keeps the number of a template that is sent back', async () => {
      const template = { kind: ConfigReleaseKind.Template, targetId: 'tpl-1' };
      releaseModel.findById
        .mockReturnValueOnce(query(request(template)))
        .mockReturnValueOnce(query(request({ ...template, status: ConfigReleaseStatus.SentBack })));
      releaseModel.findOneAndUpdate.mockReturnValue(
        chained(request({ ...template, status: ConfigReleaseStatus.SentBack })),
      );
      configTemplateService.findNextVersions.mockResolvedValue(new Map([['GEMTEX', 3]]));

      await service.sendBack(ID, 'Spalte fehlt', admin);

      expect(releaseModel.findOneAndUpdate).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ $set: expect.objectContaining({ sentBackVersion: 3 }) }),
        expect.anything(),
      );
    });

    it('sends a wave file back without touching the dictionary module', async () => {
      releaseModel.findById
        .mockReturnValueOnce(query(request({ kind: ConfigReleaseKind.WaveFile, targetId: FILE_ID })))
        .mockReturnValueOnce(query(request({ kind: ConfigReleaseKind.WaveFile, targetId: FILE_ID })));
      releaseModel.findOneAndUpdate.mockReturnValue(chained(request({ kind: ConfigReleaseKind.WaveFile })));

      await service.sendBack(ID, 'Bitte korrigieren', admin);

      expect(formVersionService.sendBack).not.toHaveBeenCalled();
      expect(releaseModel.findOneAndUpdate).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ $set: expect.objectContaining({ sentBackVersion: undefined }) }),
        expect.anything(),
      );
    });

    it('does not send a decided request back a second time', async () => {
      releaseModel.findById.mockReturnValue(query(request({ status: ConfigReleaseStatus.SentBack })));
      await expect(service.sendBack(ID, 'again', admin)).rejects.toThrow(ConflictException);
    });

    it('withdraws the request when the draft was never handed over', async () => {
      releaseModel.findById.mockReturnValue(query(request()));
      releaseModel.findOneAndUpdate.mockReturnValue(chained(request({ status: ConfigReleaseStatus.SentBack })));
      formVersionService.sendBack.mockRejectedValue(new ConflictException('not waiting'));
      formVersionService.findTarget.mockResolvedValue(formTarget(FormDefinitionState.SentBack));

      await expect(service.sendBack(ID, 'Zu wenig', admin)).rejects.toThrow('was withdrawn');
      expect(releaseModel.deleteOne).toHaveBeenCalledWith({ _id: ID });
      expect(releaseModel.updateOne).not.toHaveBeenCalled();
    });

    it('withdraws the request when the form version is gone', async () => {
      releaseModel.findById.mockReturnValue(query(request()));
      releaseModel.findOneAndUpdate.mockReturnValue(chained(request({ status: ConfigReleaseStatus.SentBack })));
      formVersionService.sendBack.mockRejectedValue(new ConflictException('not waiting'));
      formVersionService.findTarget.mockResolvedValue(undefined);

      await expect(service.sendBack(ID, 'Zu wenig', admin)).rejects.toThrow('was withdrawn');
      expect(releaseModel.deleteOne).toHaveBeenCalledWith({ _id: ID });
      expect(releaseModel.updateOne).not.toHaveBeenCalled();
    });

    it('never withdraws a decided request whose target is gone, because it is refused before the claim', async () => {
      releaseModel.findById.mockReturnValue(query(request({ status: ConfigReleaseStatus.SentBack })));

      await expect(service.sendBack(ID, 'again', admin)).rejects.toThrow('already been decided');
      expect(formVersionService.findTarget).not.toHaveBeenCalled();
      expect(releaseModel.deleteOne).not.toHaveBeenCalled();
    });

    it('gives the claim back and keeps the request when the form version is released', async () => {
      releaseModel.findById.mockReturnValue(query(request()));
      releaseModel.findOneAndUpdate.mockReturnValue(chained(request({ status: ConfigReleaseStatus.SentBack })));
      formVersionService.sendBack.mockRejectedValue(new ConflictException('not waiting'));
      formVersionService.findTarget.mockResolvedValue(formTarget(FormDefinitionState.Released));

      await expect(service.sendBack(ID, 'Zu wenig', admin)).rejects.toThrow('not waiting');
      expect(releaseModel.deleteOne).not.toHaveBeenCalled();
      expect(releaseModel.updateOne).toHaveBeenCalledWith(
        { _id: ID },
        expect.objectContaining({ $set: { status: ConfigReleaseStatus.Pending } }),
      );
    });
  });
});
