import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { getModelToken, MongooseModule } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { VirusScannerUnavailableException } from 'src/exceptions/upload/upload.exception';
import { AntivirusConfig } from 'src/modules/antivirus/antivirus.config';
import { ANTIVIRUS_CONFIG } from 'src/modules/antivirus/antivirus.constants';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { ConfigReleaseKind, ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { ConfigReleaseService } from 'src/modules/config-release/config-release.service';
import { ConfigRelease, ConfigReleaseSchema } from 'src/modules/config-release/schema/config-release.schema';
import { ConfigTemplateService } from 'src/modules/config-template/service/config-template.service';
import { FormVersionService } from 'src/modules/form-definition/form-version.service';
import { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { MAX_UPLOAD_BYTES } from 'src/shared/constants/upload-types';
import { describeWithMongo, MongoTestContext } from 'src/test/mongo-test.helper';
import { ProblemCode, WaveFileStatus } from '../enum/data-dictionary.enum';
import { WaveFile, WaveFileSchema } from '../schema/wave-file.schema';
import { DataDictionaryService } from '../service/data-dictionary.service';
import { ageField, field, toBuffer, wavePackage, wavePackageOf } from './wave-package.fixture';

const methodByKey: Record<string, VariableMethod> = { RKI_PANEL: VariableMethod.B, OTHER_B: VariableMethod.B };
const dataSourceConfigService = {
  findByKey: jest.fn(async (key: string) => (methodByKey[key] ? { key, variableMethod: methodByKey[key] } : null)),
};

/**
 * The real scan gate, with no daemon beside the tests. Scanning stays off for the cases that are
 * about the wave files themselves; the case that is about an outage turns it on, and the closed
 * port then makes the scan fail the way an unreachable daemon does.
 */
const antivirusConfig: AntivirusConfig = {
  enabled: false,
  host: '127.0.0.1',
  port: 1,
  timeoutMs: 1000,
  uploadMaxFileSize: MAX_UPLOAD_BYTES,
  failOpenProposalUploads: true,
  failOpenConfigurationUploads: false,
};

const USER = { userId: 'dsadmin-rki' };
const NOTE = { en: 'Wave 2024, first version' };

/** Wave files against a real database (F3, FDPG-30): status from config-releases, replacement, release request. */
describeWithMongo(
  'DataDictionaryServiceIT',
  [
    MongooseModule.forFeature([
      { name: WaveFile.name, schema: WaveFileSchema },
      { name: ConfigRelease.name, schema: ConfigReleaseSchema },
    ]),
    DataDictionaryService,
    ConfigReleaseService,
    // The create call is the real one; only the form-version and template sides of a decision are out of this test.
    { provide: FormVersionService, useValue: {} },
    { provide: ConfigTemplateService, useValue: {} },
    { provide: DataSourceConfigService, useValue: dataSourceConfigService },
    { provide: ANTIVIRUS_CONFIG as never, useValue: antivirusConfig },
    AntivirusService,
  ],
  (getContext) => {
    let context: MongoTestContext;
    let service: DataDictionaryService;
    let waveFileModel: Model<WaveFile>;
    let releaseModel: Model<ConfigRelease>;

    const uploadBytes = (
      buffer: Buffer,
      originalname = 'panel.json',
      mimetype: SupportedMimetype = SupportedMimetype.Json,
    ) => service.upload('RKI_PANEL', { originalname, mimetype, buffer, size: buffer.length }, USER);

    const upload = (json: object | string, key = 'RKI_PANEL', originalname = 'panel.json') => {
      const buffer = toBuffer(json as never);
      return service.upload(key, { originalname, mimetype: SupportedMimetype.Json, buffer, size: buffer.length }, USER);
    };

    /** What the minimal release does to a request (Dimitris); the release routes are not built yet. */
    const release = (fileId: string, decidedAt = new Date()) =>
      releaseModel.updateOne(
        { targetId: fileId, status: ConfigReleaseStatus.Pending },
        { $set: { status: ConfigReleaseStatus.Released, decidedBy: 'admin', decidedAt } },
      );
    const sendBack = (fileId: string) =>
      releaseModel.updateOne(
        { targetId: fileId, status: ConfigReleaseStatus.Pending },
        {
          $set: {
            status: ConfigReleaseStatus.SentBack,
            decidedBy: 'admin',
            decidedAt: new Date(),
            sendBackReason: 'Bitte korrigieren',
          },
        },
      );

    beforeEach(async () => {
      context = getContext();
      service = context.app.get(DataDictionaryService);
      waveFileModel = context.app.get(getModelToken(WaveFile.name));
      releaseModel = context.app.get(getModelToken(ConfigRelease.name));
      await Promise.all([waveFileModel.deleteMany({}), releaseModel.deleteMany({})]);
      await releaseModel.init();
    });

    it('stores a valid file with its variables, as a draft', async () => {
      const report = await upload(wavePackageOf('2024'));

      expect(report).toMatchObject({
        dataSourceKey: 'RKI_PANEL',
        readable: true,
        wave: '2024',
        version: '1.0.0',
        status: WaveFileStatus.Draft,
        problems: [],
        summary: { variables: 2, level1: 1, level2: 1, errors: 0, warnings: 0 },
        fileName: 'panel.json',
      });
      const stored = await waveFileModel.findById(report._id).lean();
      expect(stored.variables.map((variable) => variable.name)).toEqual(['sex', 'age']);
      expect(stored.uploadedBy).toBe('dsadmin-rki');
    });

    it('refuses a file that cannot be JSON, and stores nothing', async () => {
      await expect(upload(wavePackageOf('2024'), 'RKI_PANEL', 'panel.xlsx')).rejects.toThrow(BadRequestException);
      await expect(uploadBytes(Buffer.from('%PDF-1.7'))).rejects.toThrow('PDF');
      await expect(uploadBytes(Buffer.from([0x7b, 0xff, 0xfe, 0x7d]))).rejects.toThrow('not UTF-8');
      await expect(uploadBytes(Buffer.from([0x7b, 0x00, 0x7d]))).rejects.toThrow('binary');
      expect(await waveFileModel.countDocuments()).toBe(0);
    });

    it('refuses a file declared as another type, and stores nothing', async () => {
      const buffer = toBuffer(wavePackageOf('2024'));

      await expect(uploadBytes(buffer, 'panel.json', SupportedMimetype.Pdf)).rejects.toThrow(BadRequestException);
      expect(await waveFileModel.countDocuments()).toBe(0);
    });

    it('refuses the upload while the scanner cannot be reached, and stores nothing', async () => {
      antivirusConfig.enabled = true;
      try {
        await expect(upload(wavePackageOf('2024'))).rejects.toThrow(VirusScannerUnavailableException);
      } finally {
        antivirusConfig.enabled = false;
      }
      expect(await waveFileModel.countDocuments()).toBe(0);
    });

    it('keeps a file with errors, and an unreadable one, so the report can be read', async () => {
      const broken = await upload('{ "resources": [', 'RKI_PANEL', 'broken.json');
      const withError = await upload(wavePackageOf('2024', [field(), field()]));

      expect(broken).toMatchObject({ readable: false, wave: null, problems: [{ code: ProblemCode.InvalidJson }] });
      expect(withError.summary.errors).toBe(1);
      expect(await waveFileModel.countDocuments()).toBe(2);
      expect((await service.findAll('RKI_PANEL')).map((file) => file._id).sort()).toEqual(
        [broken._id, withError._id].sort(),
      );
    });

    it('replaces the unreleased file of the same wave, and only that one', async () => {
      const first = await upload(wavePackageOf('2024', [field()]));
      const otherWave = await upload(wavePackageOf('2025'));
      const second = await upload(wavePackageOf('2024'));

      const ids = (await service.findAll('RKI_PANEL')).map((file) => file._id);
      expect(ids).toEqual([otherWave._id, second._id]);
      expect(ids).not.toContain(first._id);
    });

    it('an unreadable upload replaces nothing: the open draft of the wave stays', async () => {
      const draft = await upload(wavePackageOf('2024'));
      const broken = await upload('{ "resources": [', 'RKI_PANEL', 'broken.json');

      const ids = (await service.findAll('RKI_PANEL')).map((file) => file._id).sort();
      expect(ids).toEqual([draft._id, broken._id].sort());
    });

    it('a release request made while an upload replaces its file keeps the file (no request left without a file)', async () => {
      const draft = await upload(wavePackageOf('2024'));
      // The replacing upload has stored its file and found no request for the draft; "Request release" on the draft
      // runs just before the upload deletes it.
      const deleteMany = waveFileModel.deleteMany.bind(waveFileModel);
      const spy = jest.spyOn(waveFileModel, 'deleteMany').mockImplementationOnce((async (filter: never) => {
        await service.requestRelease('RKI_PANEL', draft._id, NOTE, USER);
        return deleteMany(filter);
      }) as never);

      const replacing = await upload(wavePackageOf('2024', undefined, { version: '1.1.0' }));
      spy.mockRestore();

      const statuses = Object.fromEntries((await service.findAll('RKI_PANEL')).map((file) => [file._id, file.status]));
      expect(statuses).toEqual({ [draft._id]: WaveFileStatus.Pending, [replacing._id]: WaveFileStatus.Draft });
      expect(await releaseModel.countDocuments({ targetId: draft._id })).toBe(1);
    });

    it('refuses an upload while a file of the same wave waits for release, and stores nothing', async () => {
      const first = await upload(wavePackageOf('2024'));
      await service.requestRelease('RKI_PANEL', first._id, NOTE, USER);

      await expect(upload(wavePackageOf('2024', undefined, { version: '1.1.0' }))).rejects.toThrow(ConflictException);
      expect(await waveFileModel.countDocuments()).toBe(1);
    });

    it('creates a WAVE_FILE request; the file is then pending and cannot be discarded or requested again', async () => {
      const file = await upload(wavePackageOf('2024'));
      const report = await service.requestRelease('RKI_PANEL', file._id, NOTE, USER);

      expect(report.status).toBe(WaveFileStatus.Pending);
      const request = await releaseModel.findOne({ targetId: file._id }).lean();
      expect(request).toMatchObject({
        dataSourceKey: 'RKI_PANEL',
        kind: ConfigReleaseKind.WaveFile,
        wave: '2024',
        status: ConfigReleaseStatus.Pending,
        changeNote: { en: 'Wave 2024, first version' },
        requestedBy: 'dsadmin-rki',
      });
      await expect(service.discard('RKI_PANEL', file._id)).rejects.toThrow(ConflictException);
      await expect(service.requestRelease('RKI_PANEL', file._id, NOTE, USER)).rejects.toThrow(ConflictException);
    });

    it('refuses "Request release" for a file whose check found an error, and for an unreadable one', async () => {
      const withError = await upload(wavePackageOf('2024', [field({ type: 'text' })]));
      const broken = await upload('nope', 'RKI_PANEL', 'broken.json');

      await expect(service.requestRelease('RKI_PANEL', withError._id, NOTE, USER)).rejects.toThrow(
        'Blocked: the check found an error',
      );
      await expect(service.requestRelease('RKI_PANEL', broken._id, NOTE, USER)).rejects.toThrow(ConflictException);
      expect(await releaseModel.countDocuments()).toBe(0);
    });

    it('lets a pending request of another data source and wave stand (one pending request per wave)', async () => {
      const a = await upload(wavePackageOf('2024'));
      const b = await upload(wavePackageOf('2025'));
      const c = await upload(wavePackageOf('2024'), 'OTHER_B');

      await service.requestRelease('RKI_PANEL', a._id, NOTE, USER);
      await service.requestRelease('RKI_PANEL', b._id, NOTE, USER);
      await service.requestRelease('OTHER_B', c._id, NOTE, USER);
      expect(await releaseModel.countDocuments({ status: ConfigReleaseStatus.Pending })).toBe(3);
    });

    it('reads released, retired and sent back from the requests', async () => {
      const v1 = await upload(wavePackageOf('2024'));
      await service.requestRelease('RKI_PANEL', v1._id, NOTE, USER);
      await release(v1._id, new Date('2026-12-10T10:00:00Z'));

      const v2 = await upload(
        wavePackageOf('2024', [field(), ageField(), field({ name: 'extra' })], { version: '1.1.0' }),
      );
      expect(v2.changes).toEqual({
        againstFileId: v1._id,
        againstVersion: '1.0.0',
        added: ['extra'],
        removed: [],
        changed: [],
      });
      await service.requestRelease('RKI_PANEL', v2._id, NOTE, USER);
      await sendBack(v2._id);

      let byId = new Map((await service.findAll('RKI_PANEL')).map((file) => [file._id, file]));
      expect(byId.get(v1._id).status).toBe(WaveFileStatus.Released);
      expect(byId.get(v2._id)).toMatchObject({
        status: WaveFileStatus.SentBack,
        releaseRequest: { status: ConfigReleaseStatus.SentBack, sendBackReason: 'Bitte korrigieren' },
      });

      await service.requestRelease('RKI_PANEL', v2._id, { de: 'Korrigiert' }, USER);
      await release(v2._id, new Date('2026-12-11T10:00:00Z'));

      byId = new Map((await service.findAll('RKI_PANEL')).map((file) => [file._id, file]));
      expect(byId.get(v1._id).status).toBe(WaveFileStatus.Retired);
      expect(byId.get(v2._id).status).toBe(WaveFileStatus.Released);
      await expect(service.discard('RKI_PANEL', v1._id)).rejects.toThrow(ConflictException);
      await expect(service.discard('RKI_PANEL', v2._id)).rejects.toThrow(ConflictException);
    });

    it('never replaces a released file; a new upload lists the changes against it', async () => {
      const v1 = await upload(wavePackageOf('2024'));
      await service.requestRelease('RKI_PANEL', v1._id, NOTE, USER);
      await release(v1._id);

      const v2 = await upload(
        wavePackageOf('2024', [field({ description: 'Geschlecht (neu)' })], { version: '2.0.0' }),
      );

      expect(await waveFileModel.exists({ _id: v1._id })).toBeTruthy();
      expect(v2.changes).toMatchObject({ added: [], removed: ['age'], changed: ['sex'] });
    });

    it("stores each variable's questionnaires as a list and sums them up; a changed list is a change", async () => {
      const level = { subjects: { level_1: 'Alter und Geschlecht', level_2: 'Alter und Geschlecht' } };
      const core = ['A', 'B', 'C', 'D', 'SD'];
      const v1 = await upload(
        wavePackageOf('2024', [
          field({ metadata_fdpg: { ...level, questionnaire: core } }),
          ageField({ metadata_fdpg: { ...level, questionnaire: 'C' } }),
        ]),
      );

      expect(v1.summary.questionnaires).toEqual(core);
      const stored = await waveFileModel.findById(v1._id).lean();
      expect(stored.variables.map((variable) => variable.questionnaires)).toEqual([core, ['C']]);

      await service.requestRelease('RKI_PANEL', v1._id, NOTE, USER);
      await release(v1._id);
      const v2 = await upload(
        wavePackageOf(
          '2024',
          [
            field({ metadata_fdpg: { ...level, questionnaire: core } }),
            ageField({ metadata_fdpg: { ...level, questionnaire: ['C', 'D'] } }),
          ],
          { version: '2.0.0' },
        ),
      );

      expect(v2.summary.questionnaires).toEqual(core);
      expect(v2.changes).toMatchObject({ added: [], removed: [], changed: ['age'] });
    });

    it('VERSION_ALREADY_RELEASED: the same wave and version as a released file', async () => {
      const v1 = await upload(wavePackageOf('2024'));
      await service.requestRelease('RKI_PANEL', v1._id, NOTE, USER);
      await release(v1._id);

      const again = await upload(wavePackageOf('2024'));
      expect(again.problems.map((problem) => problem.code)).toEqual([ProblemCode.VersionAlreadyReleased]);
      await expect(service.requestRelease('RKI_PANEL', again._id, NOTE, USER)).rejects.toThrow(ConflictException);
    });

    it('WAVE_ID_MISMATCH: a file with a wave id at a data source whose files have none, and the reverse', async () => {
      const none = await upload(wavePackage());
      await service.requestRelease('RKI_PANEL', none._id, NOTE, USER);
      await release(none._id);

      const withWave = await upload(wavePackageOf('2024'));
      expect(withWave.problems).toEqual([
        expect.objectContaining({
          code: ProblemCode.WaveIdMismatch,
          params: expect.objectContaining({ fileHasWave: true }),
        }),
      ]);

      await waveFileModel.deleteMany({});
      await releaseModel.deleteMany({});
      const waved = await upload(wavePackageOf('2024'));
      await service.requestRelease('RKI_PANEL', waved._id, NOTE, USER);
      const withoutWave = await upload(wavePackage());
      expect(withoutWave.problems.map((problem) => problem.code)).toEqual([ProblemCode.WaveIdMismatch]);
    });

    it('a file without a wave id replaces the open file without one, and the release retires the older', async () => {
      const v1 = await upload(wavePackage());
      await service.requestRelease('RKI_PANEL', v1._id, NOTE, USER);
      await release(v1._id, new Date('2026-12-10T10:00:00Z'));
      const draft = await upload(wavePackage(undefined, { version: '1.0.1' }));
      const v2 = await upload(wavePackage(undefined, { version: '1.0.2' }));

      expect(await waveFileModel.exists({ _id: draft._id })).toBeNull();
      await service.requestRelease('RKI_PANEL', v2._id, NOTE, USER);
      await release(v2._id, new Date('2026-12-11T10:00:00Z'));
      const statuses = (await service.findAll('RKI_PANEL')).map((file) => [file.version, file.status]);
      expect(statuses).toEqual([
        ['1.0.2', WaveFileStatus.Released],
        ['1.0.0', WaveFileStatus.Retired],
      ]);
    });

    it("gives 404 for another data source's file and 409 for a data source without Method B", async () => {
      const file = await upload(wavePackageOf('2024'));

      await expect(service.findOne('OTHER_B', file._id)).rejects.toThrow(NotFoundException);
      await expect(service.discard('OTHER_B', file._id)).rejects.toThrow(NotFoundException);
      await expect(service.requestRelease('OTHER_B', file._id, NOTE, USER)).rejects.toThrow(NotFoundException);
      await expect(service.findOne('RKI_PANEL', 'not-an-id')).rejects.toThrow(NotFoundException);
      methodByKey.METHOD_A = VariableMethod.A;
      await expect(service.findAll('METHOD_A')).rejects.toThrow(ConflictException);
      await expect(service.findAll('NONE')).rejects.toThrow(NotFoundException);
    });

    it('"Discard" removes a draft and a sent-back file', async () => {
      const draft = await upload(wavePackageOf('2024'));
      await service.discard('RKI_PANEL', draft._id);
      expect(await waveFileModel.countDocuments()).toBe(0);

      const sent = await upload(wavePackageOf('2024'));
      await service.requestRelease('RKI_PANEL', sent._id, NOTE, USER);
      await sendBack(sent._id);
      await service.discard('RKI_PANEL', sent._id);
      expect(await waveFileModel.countDocuments()).toBe(0);
    });

    it('a key change rewrites the wave files with the other key holders (the collection name matches)', () => {
      expect(waveFileModel.collection.collectionName).toBe('wave-files');
    });
  },
);
