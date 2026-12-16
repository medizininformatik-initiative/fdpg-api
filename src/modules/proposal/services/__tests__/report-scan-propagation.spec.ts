import { Test, TestingModule } from '@nestjs/testing';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { EventEngineService } from 'src/modules/event-engine/event-engine.service';
import { VirusDetectedException, VirusScannerUnavailableException } from 'src/exceptions/upload/upload.exception';
import { PublicStorageService } from 'src/modules/storage';
import { StorageService } from 'src/modules/storage/storage.service';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { getError } from 'test/get-error';
import { ReportCreateDto, ReportUpdateDto } from '../../dto/proposal/report.dto';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { ProposalDocument } from '../../schema/proposal.schema';
import { ProposalCrudService } from '../proposal-crud.service';
import { ProposalReportService } from '../proposal-report.service';
import { RegistrationFormReportService } from '../registration-form-report.service';

const user = {
  userId: 'userId',
  roles: [Role.Researcher],
  singleKnownRole: Role.Researcher,
} as unknown as IRequestUser;

const fileOf = (name: string) =>
  ({
    fieldname: 'files',
    originalname: name,
    mimetype: 'application/pdf',
    buffer: Buffer.from(name),
    size: name.length,
  }) as Express.Multer.File;

const proposalDocument = () =>
  ({
    _id: 'proposalId',
    projectAbbreviation: 'ABC',
    status: ProposalStatus.FdpgCheck,
    reports: [],
    save: jest.fn().mockImplementation(function () {
      return this;
    }),
  }) as unknown as ProposalDocument;

/**
 * Promise.allSettled keeps only fulfilled results, which for a scan rejection would return 201
 * while the infected file was silently dropped. These cover every settled boundary on the report
 * paths, plus the multi-file rule that one rejected file fails the whole request.
 */
describe('report upload scan propagation', () => {
  let reportService: ProposalReportService;
  let proposalCrudService: jest.Mocked<ProposalCrudService>;
  let storageService: jest.Mocked<StorageService>;
  let registrationFormReportService: jest.Mocked<RegistrationFormReportService>;
  let antivirusService: jest.Mocked<AntivirusService>;

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProposalReportService,
        { provide: ProposalCrudService, useValue: { findDocument: jest.fn() } },
        { provide: EventEngineService, useValue: { handleProposalReportCreate: jest.fn() } },
        {
          provide: StorageService,
          useValue: {
            uploadFile: jest.fn().mockResolvedValue(undefined),
            deleteManyBlobs: jest.fn(),
            getSasUrl: jest.fn().mockResolvedValue('downloadUrl'),
          },
        },
        {
          provide: PublicStorageService,
          useValue: { uploadFile: jest.fn(), getPublicUrl: jest.fn().mockReturnValue('publicUrl') },
        },
        {
          provide: RegistrationFormReportService,
          useValue: {
            handleReportCreate: jest.fn().mockResolvedValue(undefined),
            handleReportUpdate: jest.fn().mockResolvedValue(undefined),
            setRegistrationOutOfSync: jest.fn(),
          },
        },
        {
          provide: AntivirusService,
          useValue: {
            assertFileIsAcceptable: jest.fn().mockResolvedValue(undefined),
            assertFilesAreAcceptable: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    reportService = module.get(ProposalReportService);
    proposalCrudService = module.get(ProposalCrudService);
    storageService = module.get(StorageService);
    registrationFormReportService = module.get(RegistrationFormReportService);
    antivirusService = module.get(AntivirusService);
  });

  describe('createReport', () => {
    const createDto = Object.assign(new ReportCreateDto(), { title: 'title', content: 'content' });

    it('scans every file before any of them is written', async () => {
      const document = proposalDocument();
      proposalCrudService.findDocument.mockResolvedValue(document);
      const files = [fileOf('a.pdf'), fileOf('b.pdf'), fileOf('c.pdf')];

      const order: string[] = [];
      (antivirusService.assertFilesAreAcceptable as jest.Mock).mockImplementationOnce(async () => {
        order.push('scan');
      });
      storageService.uploadFile.mockImplementation(async () => {
        order.push('upload');
        return { scanned: true };
      });

      await reportService.createReport('proposalId', createDto, files, user);

      expect(order[0]).toBe('scan');
      expect(antivirusService.assertFilesAreAcceptable).toHaveBeenCalledWith(files, expect.anything());
    });

    it('fails the whole request and persists nothing when one of three files is infected', async () => {
      const document = proposalDocument();
      proposalCrudService.findDocument.mockResolvedValue(document);
      (antivirusService.assertFilesAreAcceptable as jest.Mock).mockRejectedValueOnce(new VirusDetectedException());

      const error = await getError(
        async () =>
          await reportService.createReport(
            'proposalId',
            createDto,
            [fileOf('clean.pdf'), fileOf('eicar.pdf'), fileOf('other.pdf')],
            user,
          ),
      );

      expect(error).toBeInstanceOf(VirusDetectedException);
      expect(storageService.uploadFile).not.toHaveBeenCalled();
      expect(document.save).not.toHaveBeenCalled();
      // The create-report response mints a 7-day presigned URL; none may exist for a rejected file.
      expect(storageService.getSasUrl).not.toHaveBeenCalled();
    });

    it('does not expose a signature name in the rejection body', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposalDocument());
      (antivirusService.assertFilesAreAcceptable as jest.Mock).mockRejectedValueOnce(new VirusDetectedException());

      const error = (await getError(
        async () => await reportService.createReport('proposalId', createDto, [fileOf('a.pdf')], user),
      )) as VirusDetectedException;

      expect(JSON.stringify(error.getResponse())).not.toMatch(/Eicar|signature/i);
    });

    it('propagates a scan rejection raised inside the upload tasks', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposalDocument());
      storageService.uploadFile.mockRejectedValueOnce(new VirusScannerUnavailableException());

      const error = await getError(
        async () => await reportService.createReport('proposalId', createDto, [fileOf('a.pdf')], user),
      );

      expect(error).toBeInstanceOf(VirusScannerUnavailableException);
    });

    it('propagates a scan rejection raised by the registration sync task', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposalDocument());
      registrationFormReportService.handleReportCreate.mockRejectedValueOnce(new VirusDetectedException());

      const error = await getError(
        async () => await reportService.createReport('proposalId', createDto, [fileOf('a.pdf')], user),
      );

      expect(error).toBeInstanceOf(VirusDetectedException);
    });

    it('takes the report and its files back out when the registration refuses its copy (S11)', async () => {
      const document = proposalDocument();
      proposalCrudService.findDocument.mockResolvedValue(document);
      storageService.uploadFile.mockResolvedValue({ scanned: true });
      registrationFormReportService.handleReportCreate.mockRejectedValueOnce(new VirusDetectedException());
      const eventEngineService = (reportService as any).eventEngineService;

      const error = await getError(
        async () => await reportService.createReport('proposalId', createDto, [fileOf('a.pdf')], user),
      );

      expect(error).toBeInstanceOf(VirusDetectedException);
      expect(document.reports).toEqual([]);
      expect(document.save).toHaveBeenCalledTimes(2);
      expect(storageService.deleteManyBlobs).toHaveBeenCalledWith([expect.stringContaining('proposalId')]);
      expect(eventEngineService.handleProposalReportCreate).not.toHaveBeenCalled();
    });

    it('deletes the files it already stored when a later file is refused, and saves nothing (S11)', async () => {
      const document = proposalDocument();
      proposalCrudService.findDocument.mockResolvedValue(document);
      storageService.uploadFile
        .mockResolvedValueOnce({ scanned: true })
        .mockRejectedValueOnce(new VirusScannerUnavailableException());

      const error = await getError(
        async () => await reportService.createReport('proposalId', createDto, [fileOf('a.pdf'), fileOf('b.pdf')], user),
      );

      expect(error).toBeInstanceOf(VirusScannerUnavailableException);
      expect(storageService.deleteManyBlobs).toHaveBeenCalledTimes(1);
      expect(storageService.deleteManyBlobs.mock.calls[0][0]).toHaveLength(1);
      expect(document.save).not.toHaveBeenCalled();
    });

    it('keeps today‘s tolerance for an unrelated transient failure', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposalDocument());
      registrationFormReportService.handleReportCreate.mockRejectedValueOnce(new Error('registry unreachable'));
      storageService.getSasUrl.mockRejectedValueOnce(new Error('presign unavailable'));

      await expect(reportService.createReport('proposalId', createDto, [fileOf('a.pdf')], user)).resolves.toBeDefined();
    });
  });

  describe('updateReport', () => {
    const updateDto = Object.assign(new ReportUpdateDto(), {
      title: 'title',
      content: 'content',
      keepUploads: [],
    });

    const documentWithReport = () => {
      const document = proposalDocument();
      (document.reports as unknown[]).push({
        _id: { toString: () => 'reportId' },
        uploads: [],
        toObject: () => ({ uploads: [] }),
      });
      document.save = jest.fn().mockResolvedValue({
        reports: [{ _id: { toString: () => 'reportId' }, uploads: [], toObject: () => ({ uploads: [] }) }],
      });
      return document;
    };

    it('fails the request and writes nothing when a file is infected', async () => {
      const document = documentWithReport();
      proposalCrudService.findDocument.mockResolvedValue(document);
      (antivirusService.assertFilesAreAcceptable as jest.Mock).mockRejectedValueOnce(new VirusDetectedException());

      const error = await getError(
        async () => await reportService.updateReport('proposalId', 'reportId', updateDto, [fileOf('eicar.pdf')], user),
      );

      expect(error).toBeInstanceOf(VirusDetectedException);
      expect(storageService.uploadFile).not.toHaveBeenCalled();
      expect(document.save).not.toHaveBeenCalled();
    });

    it('propagates a scan rejection raised by the registration sync task', async () => {
      proposalCrudService.findDocument.mockResolvedValue(documentWithReport());
      registrationFormReportService.handleReportUpdate.mockRejectedValueOnce(new VirusScannerUnavailableException());

      const error = await getError(
        async () => await reportService.updateReport('proposalId', 'reportId', updateDto, [fileOf('a.pdf')], user),
      );

      expect(error).toBeInstanceOf(VirusScannerUnavailableException);
    });

    describe('before the removed attachments are dropped', () => {
      const replaceDto = Object.assign(new ReportUpdateDto(), {
        title: 'title',
        content: 'content',
        keepUploads: ['keptUploadId'],
      });

      const documentWithAttachments = () => {
        const document = proposalDocument();
        const uploads = [
          { _id: { toString: () => 'keptUploadId' }, blobName: 'kept-blob' },
          { _id: { toString: () => 'droppedUploadId' }, blobName: 'dropped-blob' },
        ];
        (document.reports as unknown[]).push({
          _id: { toString: () => 'reportId' },
          uploads,
          toObject: () => ({ uploads: [] }),
        });
        document.save = jest.fn().mockResolvedValue({
          reports: [{ _id: { toString: () => 'reportId' }, uploads: [], toObject: () => ({ uploads: [] }) }],
        });
        return document;
      };

      it('scans before deleting the blobs the update would replace', async () => {
        proposalCrudService.findDocument.mockResolvedValue(documentWithAttachments());

        const order: string[] = [];
        (antivirusService.assertFilesAreAcceptable as jest.Mock).mockImplementationOnce(async () => {
          order.push('scan');
        });
        storageService.deleteManyBlobs.mockImplementationOnce(async () => {
          order.push('delete');
        });

        await reportService.updateReport('proposalId', 'reportId', replaceDto, [fileOf('new.pdf')], user);

        expect(order).toEqual(['scan', 'delete']);
      });

      it('deletes the replaced files only after the save holds (S11)', async () => {
        const document = documentWithAttachments();
        proposalCrudService.findDocument.mockResolvedValue(document);
        const order: string[] = [];
        (document.save as jest.Mock).mockImplementationOnce(async () => {
          order.push('save');
          return { reports: [{ _id: { toString: () => 'reportId' }, toObject: () => ({ uploads: [] }) }] };
        });
        storageService.deleteManyBlobs.mockImplementationOnce(async () => {
          order.push('delete');
        });

        await reportService.updateReport('proposalId', 'reportId', replaceDto, [fileOf('new.pdf')], user);

        expect(order).toEqual(['save', 'delete']);
        expect(storageService.deleteManyBlobs).toHaveBeenCalledWith(['dropped-blob']);
      });

      it('keeps the stored report and its files when storing a new file is refused (S11)', async () => {
        const document = documentWithAttachments();
        proposalCrudService.findDocument.mockResolvedValue(document);
        storageService.uploadFile.mockRejectedValueOnce(new VirusScannerUnavailableException());

        const error = await getError(
          async () => await reportService.updateReport('proposalId', 'reportId', replaceDto, [fileOf('a.pdf')], user),
        );

        expect(error).toBeInstanceOf(VirusScannerUnavailableException);
        expect(storageService.deleteManyBlobs).not.toHaveBeenCalled();
        expect(document.reports[0].uploads.map((upload) => upload.blobName)).toEqual(['kept-blob', 'dropped-blob']);
        expect(document.save).not.toHaveBeenCalled();
      });

      it('deletes nothing and keeps the attachment references when the scan rejects', async () => {
        const document = documentWithAttachments();
        proposalCrudService.findDocument.mockResolvedValue(document);
        (antivirusService.assertFilesAreAcceptable as jest.Mock).mockRejectedValueOnce(new VirusDetectedException());

        const error = await getError(
          async () =>
            await reportService.updateReport('proposalId', 'reportId', replaceDto, [fileOf('eicar.pdf')], user),
        );

        expect(error).toBeInstanceOf(VirusDetectedException);
        expect(storageService.deleteManyBlobs).not.toHaveBeenCalled();
        expect(document.reports[0].uploads.map((upload) => upload.blobName)).toEqual(['kept-blob', 'dropped-blob']);
        expect(document.save).not.toHaveBeenCalled();
      });

      it('keeps the attachment references when the scanner is unreachable', async () => {
        const document = documentWithAttachments();
        proposalCrudService.findDocument.mockResolvedValue(document);
        (antivirusService.assertFilesAreAcceptable as jest.Mock).mockRejectedValueOnce(
          new VirusScannerUnavailableException(),
        );

        const error = await getError(
          async () => await reportService.updateReport('proposalId', 'reportId', replaceDto, [fileOf('a.pdf')], user),
        );

        expect(error).toBeInstanceOf(VirusScannerUnavailableException);
        expect(storageService.deleteManyBlobs).not.toHaveBeenCalled();
        expect(document.reports[0].uploads).toHaveLength(2);
      });
    });
  });
});
