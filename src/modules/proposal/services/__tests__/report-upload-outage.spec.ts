import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { AntivirusConfig } from 'src/modules/antivirus/antivirus.config';
import { findClosedPort } from 'src/modules/antivirus/__tests__/stub-clamd.server';
import { VirusDetectedException, VirusScannerUnavailableException } from 'src/exceptions/upload/upload.exception';
import { EventEngineService } from 'src/modules/event-engine/event-engine.service';
import { PublicStorageService } from 'src/modules/storage';
import { StorageService } from 'src/modules/storage/storage.service';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { getError } from 'test/get-error';
import { ReportCreateDto, ReportUpdateDto } from '../../dto/proposal/report.dto';
import { ProposalStatus } from '../../enums/proposal-status.enum';
import { ProposalType } from '../../enums/proposal-type.enum';
import { Proposal, ProposalDocument } from '../../schema/proposal.schema';
import { ProposalCrudService } from '../proposal-crud.service';
import { ProposalReportService } from '../proposal-report.service';
import { RegistrationFormCrudService } from '../registration-form-crud.service';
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

const createDto = () => Object.assign(new ReportCreateDto(), { title: 'title', content: 'content' });

/**
 * Report attachments are a proposal upload, so an unreachable scanner must not refuse them. The
 * whole operation completes, the copy into the public bucket included, and each attachment is
 * recorded as kept without a scan.
 *
 * These run the real gate against a closed port, with the shipped defaults for the two groups.
 */
describe('report uploads while the scanner is unreachable', () => {
  let reportService: ProposalReportService;
  let antivirusService: AntivirusService;
  let proposalCrudService: jest.Mocked<ProposalCrudService>;
  let storageService: jest.Mocked<StorageService>;
  let publicStorageService: jest.Mocked<PublicStorageService>;
  let eventEngineService: jest.Mocked<EventEngineService>;

  const registration = () =>
    ({
      _id: 'registrationId',
      projectAbbreviation: 'ABC-REG',
      type: ProposalType.RegisteringForm,
      registerInfo: { originalProposalId: 'proposalId' },
      reports: [],
      save: jest.fn().mockImplementation(function () {
        return this;
      }),
    }) as unknown as ProposalDocument;

  const proposalDocument = (overrides: Record<string, unknown> = {}) =>
    ({
      _id: 'proposalId',
      projectAbbreviation: 'ABC',
      type: ProposalType.ApplicationForm,
      status: ProposalStatus.FdpgCheck,
      registerInfo: {},
      reports: [],
      save: jest.fn().mockImplementation(function () {
        return this;
      }),
      ...overrides,
    }) as unknown as ProposalDocument;

  const documentWithAttachments = () => {
    const document = proposalDocument();
    (document.reports as unknown[]).push({
      _id: { toString: () => 'reportId' },
      uploads: [
        { _id: { toString: () => 'keptUploadId' }, blobName: 'kept-blob' },
        { _id: { toString: () => 'droppedUploadId' }, blobName: 'dropped-blob' },
      ],
      toObject: () => ({ uploads: [] }),
    });
    document.save = jest.fn().mockResolvedValue({
      reports: [{ _id: { toString: () => 'reportId' }, uploads: [], toObject: () => ({ uploads: [] }) }],
    });
    return document;
  };

  const useModule = async (overrides: Partial<AntivirusConfig> = {}) => {
    const config: AntivirusConfig = {
      enabled: true,
      host: '127.0.0.1',
      port: await findClosedPort(),
      timeoutMs: 500,
      uploadMaxFileSize: 52428800,
      failOpenProposalUploads: true,
      failOpenConfigurationUploads: false,
      ...overrides,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProposalReportService,
        RegistrationFormReportService,
        RegistrationFormCrudService,
        { provide: AntivirusService, useValue: new AntivirusService(config) },
        { provide: getModelToken(Proposal.name), useValue: { updateOne: jest.fn().mockResolvedValue(undefined) } },
        { provide: ProposalCrudService, useValue: { findDocument: jest.fn() } },
        { provide: EventEngineService, useValue: { handleProposalReportCreate: jest.fn() } },
        {
          provide: StorageService,
          useValue: {
            uploadFile: jest.fn().mockResolvedValue({ scanned: false }),
            deleteManyBlobs: jest.fn().mockResolvedValue(undefined),
            getSasUrl: jest.fn().mockResolvedValue('downloadUrl'),
          },
        },
        {
          provide: PublicStorageService,
          useValue: {
            uploadFile: jest.fn().mockResolvedValue({ scanned: false }),
            deleteManyBlobs: jest.fn().mockResolvedValue(undefined),
            getPublicUrl: jest.fn().mockResolvedValue('publicUrl'),
          },
        },
      ],
    }).compile();

    reportService = module.get(ProposalReportService);
    antivirusService = module.get(AntivirusService);
    proposalCrudService = module.get(ProposalCrudService);
    storageService = module.get(StorageService);
    publicStorageService = module.get(PublicStorageService);
    eventEngineService = module.get(EventEngineService);
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    await useModule();
  });

  afterEach(() => jest.restoreAllMocks());

  /**
   * An MII application can carry a registerFormId, set by an FDPG member, and its report files
   * then reach the public bucket. The applicant is the one who uploads them, so a refusal here
   * would be a scanner outage shown to an MII user.
   */
  describe('on an application form that carries a registering form', () => {
    let proposal: ProposalDocument;

    const linkProposal = (document: ProposalDocument) => {
      proposal = document;
      proposalCrudService.findDocument.mockImplementation(async (id: string) =>
        id === 'registrationId' ? registration() : proposal,
      );
    };

    beforeEach(() => linkProposal(proposalDocument({ registerFormId: 'registrationId' })));

    it('completes the upload, the copy into the public bucket included', async () => {
      await expect(
        reportService.createReport('proposalId', createDto(), [fileOf('a.pdf')], user),
      ).resolves.toBeDefined();

      expect(storageService.uploadFile).toHaveBeenCalledTimes(1);
      expect(publicStorageService.uploadFile).toHaveBeenCalledTimes(1);
      expect(proposal.save).toHaveBeenCalled();
    });

    it('records the stored attachment as kept without a scan', async () => {
      await reportService.createReport('proposalId', createDto(), [fileOf('a.pdf')], user);

      expect(proposal.reports[0].uploads[0].unscanned).toBe(true);
    });

    it('still refuses an infected file on that same path', async () => {
      jest.spyOn(antivirusService, 'assertFilesAreAcceptable').mockRejectedValue(new VirusDetectedException());

      const error = await getError(
        async () => await reportService.createReport('proposalId', createDto(), [fileOf('eicar.pdf')], user),
      );

      expect(error).toBeInstanceOf(VirusDetectedException);
      expect(storageService.uploadFile).not.toHaveBeenCalled();
      expect(publicStorageService.uploadFile).not.toHaveBeenCalled();
    });
  });

  describe('on a plain application form', () => {
    it('completes the upload and notifies as usual', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposalDocument());

      await expect(
        reportService.createReport('proposalId', createDto(), [fileOf('a.pdf')], user),
      ).resolves.toBeDefined();

      expect(storageService.uploadFile).toHaveBeenCalledTimes(1);
      expect(eventEngineService.handleProposalReportCreate).toHaveBeenCalledTimes(1);
    });

    it('completes an update without dropping the attachments it was asked to keep', async () => {
      proposalCrudService.findDocument.mockResolvedValue(documentWithAttachments());
      const updateDto = Object.assign(new ReportUpdateDto(), {
        title: 'title',
        content: 'content',
        keepUploads: ['keptUploadId'],
      });

      await expect(
        reportService.updateReport('proposalId', 'reportId', updateDto, [fileOf('a.pdf')], user),
      ).resolves.toBeDefined();

      expect(storageService.deleteManyBlobs).toHaveBeenCalledWith(['dropped-blob']);
      expect(storageService.uploadFile).toHaveBeenCalledTimes(1);
    });
  });

  describe('once the client restricts the proposal uploads', () => {
    it('refuses the same upload with 503 and writes nothing', async () => {
      await useModule({ failOpenProposalUploads: false });
      proposalCrudService.findDocument.mockResolvedValue(proposalDocument());

      const error = await getError(
        async () => await reportService.createReport('proposalId', createDto(), [fileOf('a.pdf')], user),
      );

      expect(error).toBeInstanceOf(VirusScannerUnavailableException);
      expect(storageService.uploadFile).not.toHaveBeenCalled();
      expect(eventEngineService.handleProposalReportCreate).not.toHaveBeenCalled();
    });
  });
});
