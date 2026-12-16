import { BadRequestException, ConflictException, HttpStatus, NotFoundException } from '@nestjs/common';
import { UploadException } from 'src/exceptions/upload/upload.exception';
import { VirusScannerUnavailableException } from 'src/exceptions/upload/upload.exception';
import { ConfigReleaseKind, ConfigReleaseStatus } from 'src/modules/config-release/enum/config-release.enum';
import { VariableMethod } from 'src/modules/data-source-config/enum/data-source-config.enum';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { WaveFileStatus } from '../enum/data-dictionary.enum';
import { DataDictionaryService, MAX_WAVE_FILE_DOCUMENT_BYTES } from '../service/data-dictionary.service';
import { field, toBuffer, wavePackageOf } from './wave-package.fixture';

const FILE_ID = '65b000000000000000000001';
const USER = { userId: 'dsadmin-rki', fullName: 'Rita Panel' };

const uploaded = (buffer: Buffer, originalname = 'x.json', mimetype = SupportedMimetype.Json) => ({
  originalname,
  mimetype,
  buffer,
  size: buffer.length,
});

const storedFile = (overrides: Record<string, unknown> = {}) => ({
  _id: FILE_ID,
  dataSourceKey: 'RKI_PANEL',
  readable: true,
  wave: '2024',
  version: '1.0.0',
  problems: [],
  summary: { variables: 2, level1: 1, level2: 1, questionnaires: [], errorCount: 0, warningCount: 0 },
  fileName: 'panel.json',
  fileSize: 100,
  uploadedBy: 'dsadmin-rki',
  uploadedAt: new Date('2026-12-10T10:00:00Z'),
  ...overrides,
});

describe('DataDictionaryService', () => {
  const lean = (result: unknown) => ({ lean: jest.fn().mockResolvedValue(result) });
  const waveFileModel = {
    find: jest.fn(),
    findById: jest.fn(),
    create: jest.fn(),
    deleteOne: jest.fn(),
    deleteMany: jest.fn(),
    findOneAndUpdate: jest.fn(),
  };
  const configReleaseModel = { find: jest.fn(), deleteOne: jest.fn() };
  const configReleaseService = { create: jest.fn(), deleteById: jest.fn() };
  const dataSourceConfigService = { findByKey: jest.fn() };
  const antivirusService = { assertFileIsAcceptable: jest.fn() };
  const service = new DataDictionaryService(
    waveFileModel as never,
    configReleaseModel as never,
    configReleaseService as never,
    dataSourceConfigService as never,
    antivirusService as never,
  );

  const given = (files: unknown[], requests: unknown[] = []) => {
    waveFileModel.find.mockReturnValue(lean(files));
    configReleaseModel.find.mockReturnValue(lean(requests));
  };

  beforeEach(() => {
    jest.resetAllMocks();
    dataSourceConfigService.findByKey.mockResolvedValue({ key: 'RKI_PANEL', variableMethod: VariableMethod.B });
    antivirusService.assertFileIsAcceptable.mockResolvedValue({ scanned: true });
    waveFileModel.create.mockImplementation(async (doc) => ({ toObject: () => ({ _id: 'new', ...doc }) }));
    given([]);
  });

  describe('every route', () => {
    it('normalises the key and refuses a data source without a record (404) or with another method (409)', async () => {
      dataSourceConfigService.findByKey.mockResolvedValueOnce(null);
      await expect(service.findAll(' rki_panel ')).rejects.toThrow(NotFoundException);
      expect(dataSourceConfigService.findByKey).toHaveBeenCalledWith('RKI_PANEL');

      dataSourceConfigService.findByKey.mockResolvedValueOnce({ key: 'GEMTEX', variableMethod: VariableMethod.A });
      await expect(service.upload('GEMTEX', undefined, USER)).rejects.toThrow(ConflictException);
      expect(waveFileModel.create).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('lists the newest wave first, then the newest upload, without variables', async () => {
      given([
        storedFile({ _id: 'a', wave: '2023' }),
        storedFile({ _id: 'b', wave: '2024', uploadedAt: new Date('2026-12-01') }),
        storedFile({ _id: 'c', wave: '2024', uploadedAt: new Date('2026-12-09') }),
      ]);

      const files = await service.findAll('RKI_PANEL');

      expect(files.map((file) => file._id)).toEqual(['c', 'b', 'a']);
      expect(waveFileModel.find).toHaveBeenCalledWith({ dataSourceKey: 'RKI_PANEL' }, { variables: 0 });
      expect(configReleaseModel.find).toHaveBeenCalledWith({
        dataSourceKey: 'RKI_PANEL',
        kind: ConfigReleaseKind.WaveFile,
      });
      expect(files[0]).not.toHaveProperty('variables');
      expect(files[0]).not.toHaveProperty('problems');
    });
  });

  describe('upload', () => {
    it('refuses a request without a file', async () => {
      await expect(service.upload('RKI_PANEL', undefined, USER)).rejects.toThrow(BadRequestException);
    });

    it('scans the file under its own purpose before anything is stored, and stops when the gate refuses', async () => {
      antivirusService.assertFileIsAcceptable.mockRejectedValue(new VirusScannerUnavailableException());
      const buffer = toBuffer(wavePackageOf('2024'));

      await expect(service.upload('RKI_PANEL', uploaded(buffer), USER)).rejects.toThrow(
        VirusScannerUnavailableException,
      );
      expect(antivirusService.assertFileIsAcceptable).toHaveBeenCalledWith(
        expect.objectContaining({ buffer }),
        expect.objectContaining({ purpose: ConfigUpload.DataDictionaryWaveFile }),
      );
      expect(waveFileModel.create).not.toHaveBeenCalled();
    });

    it('refuses a file that cannot be JSON before it is scanned or stored', async () => {
      const buffer = toBuffer(wavePackageOf('2024'));

      await expect(service.upload('RKI_PANEL', uploaded(buffer, 'x.xlsx'), USER)).rejects.toThrow(BadRequestException);
      expect(antivirusService.assertFileIsAcceptable).not.toHaveBeenCalled();
      expect(waveFileModel.create).not.toHaveBeenCalled();
    });

    it('answers 413, and stores nothing, when the stored list would pass the database limit (S11)', async () => {
      given([storedFile({ _id: 'old' })]);
      const buffer = toBuffer(
        wavePackageOf('2024', [field({ description: 'x'.repeat(MAX_WAVE_FILE_DOCUMENT_BYTES) })]),
      );

      const error = await service.upload('RKI_PANEL', uploaded(buffer), USER).catch((thrown) => thrown);
      expect(error).toBeInstanceOf(UploadException);
      expect(error.getStatus()).toBe(HttpStatus.PAYLOAD_TOO_LARGE);
      expect(waveFileModel.create).not.toHaveBeenCalled();
      expect(waveFileModel.deleteMany).not.toHaveBeenCalled();
    });

    it('deletes a replaced draft only while it is unchanged since it was read', async () => {
      const updatedAt = new Date('2026-12-10T09:00:00Z');
      given([storedFile({ _id: 'old', updatedAt })]);
      const buffer = toBuffer(wavePackageOf('2024', undefined, { version: '1.1.0' }));

      await service.upload('RKI_PANEL', uploaded(buffer), USER);

      expect(waveFileModel.deleteMany).toHaveBeenCalledWith({
        dataSourceKey: 'RKI_PANEL',
        $or: [{ _id: 'old', updatedAt }],
      });
    });

    it('an unreadable upload replaces nothing', async () => {
      given([storedFile({ _id: 'old' })]);
      const buffer = Buffer.from('{ "resources": [');

      const report = await service.upload('RKI_PANEL', uploaded(buffer), USER);

      expect(report.readable).toBe(false);
      expect(waveFileModel.deleteMany).not.toHaveBeenCalled();
    });

    it('keeps a replaced draft whose release was requested in the meantime', async () => {
      given([storedFile({ _id: 'old' })]);
      configReleaseModel.find
        .mockReturnValueOnce(lean([]))
        .mockReturnValueOnce(lean([{ targetId: 'old', status: ConfigReleaseStatus.Pending }]));
      const buffer = toBuffer(wavePackageOf('2024', undefined, { version: '1.1.0' }));

      const report = await service.upload('RKI_PANEL', uploaded(buffer), USER);

      expect(report.status).toBe(WaveFileStatus.Draft);
      expect(waveFileModel.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('requestRelease', () => {
    it('needs a change note', async () => {
      await expect(service.requestRelease('RKI_PANEL', FILE_ID, { de: ' ' }, USER)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('answers 404 for an unknown file', async () => {
      await expect(service.requestRelease('RKI_PANEL', FILE_ID, { en: 'note' }, USER)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('answers 409 when the create call refuses a second pending request of the wave', async () => {
      given([storedFile()]);
      configReleaseService.create.mockRejectedValue(
        new ConflictException('A file of this wave is already waiting for release'),
      );

      await expect(service.requestRelease('RKI_PANEL', FILE_ID, { en: 'note' }, USER)).rejects.toThrow(
        'already waiting for release',
      );
    });

    it('takes the request back when the file was replaced in the meantime', async () => {
      given([storedFile()]);
      configReleaseService.create.mockResolvedValue({ _id: 'request' });
      waveFileModel.findOneAndUpdate.mockResolvedValue(null);

      await expect(service.requestRelease('RKI_PANEL', FILE_ID, { en: ' note ' }, USER)).rejects.toThrow(
        'replaced in the meantime',
      );
      expect(configReleaseService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          changeNote: { de: undefined, en: 'note' },
          wave: '2024',
          targetId: FILE_ID,
          requestedByName: 'Rita Panel',
        }),
      );
      // The request is taken back through config-release, the one module that writes requests (decision 16).
      expect(configReleaseService.deleteById).toHaveBeenCalledWith('request');
      expect(configReleaseModel.deleteOne).not.toHaveBeenCalled();
    });

    it('passes on any other database error', async () => {
      given([storedFile({ wave: null })]);
      configReleaseService.create.mockRejectedValue(new Error('down'));

      await expect(service.requestRelease('RKI_PANEL', FILE_ID, { en: 'note' }, USER)).rejects.toThrow('down');
      expect(configReleaseService.create).toHaveBeenCalledWith(expect.objectContaining({ wave: undefined }));
    });
  });

  describe('discard', () => {
    it('removes a draft of this data source only', async () => {
      given([storedFile()]);
      await service.discard('RKI_PANEL', FILE_ID);
      expect(waveFileModel.deleteOne).toHaveBeenCalledWith({ _id: FILE_ID, dataSourceKey: 'RKI_PANEL' });
    });

    it('refuses a pending file', async () => {
      given([storedFile()], [{ targetId: FILE_ID, status: ConfigReleaseStatus.Pending, requestedAt: new Date() }]);
      await expect(service.discard('RKI_PANEL', FILE_ID)).rejects.toThrow(ConflictException);
      expect(waveFileModel.deleteOne).not.toHaveBeenCalled();
    });
  });
});
