import { Test, TestingModule } from '@nestjs/testing';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ConfigService } from '@nestjs/config';
import * as minio from 'minio';
import { AdminConfigService } from 'src/modules/admin/admin-config.service';
import { FeasibilityService } from 'src/modules/feasibility/feasibility.service';
import { PdfEngineService } from 'src/modules/pdf-engine/pdf-engine.service';
import { StorageService } from 'src/modules/storage/storage.service';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { SupportedMimetype } from '../../enums/supported-mime-type.enum';
import { getModelToken } from '@nestjs/mongoose';
import { Proposal, ProposalDocument } from '../../schema/proposal.schema';
import { ProposalPdfService } from '../proposal-pdf.service';
import { FormDefinitionService } from 'src/modules/form-definition/form-definition.service';
import { DataSourceConfigService } from 'src/modules/data-source-config/service/data-source-config.service';

const user = {
  userId: 'userId',
  roles: [Role.Researcher],
  singleKnownRole: Role.Researcher,
  assignedDataSources: [PlatformIdentifier.Mii],
} as unknown as IRequestUser;

const S3_CONFIG: Record<string, string> = {
  S3_ENDPOINT: 'minio',
  S3_PORT: '9000',
  S3_USE_SSL: 'false',
  S3_BUCKET: 'private-bucket',
  S3_PUBLIC_BUCKET: 'public-bucket',
  S3_ACCESSKEY: 'key',
  S3_SECRETKEY: 'secret',
};

/**
 * Files the API builds itself are not submitted to the scan gate. The upload happens after the
 * response has gone out, where a refusal has no caller, so a scanner outage would silently cost a
 * proposal its generated PDF.
 */
describe('generated proposal PDF and the scan gate', () => {
  let pdfService: ProposalPdfService;
  let storageService: StorageService;
  let antivirusService: { assertFileIsAcceptable: jest.Mock; assertFilesAreAcceptable: jest.Mock };
  let feasibilityService: { getQueryContentById: jest.Mock };
  let scheduledTask: () => Promise<void>;
  const putObject = jest.fn().mockResolvedValue({});
  const proposalModel = { updateOne: jest.fn().mockResolvedValue({}) };

  const proposalDocument = () =>
    ({
      _id: 'proposalId',
      projectAbbreviation: 'ABC',
      selectedDataSources: [PlatformIdentifier.Mii],
      uploads: [],
      userProject: {},
      save: jest.fn().mockResolvedValue(undefined),
      toObject: jest.fn().mockReturnValue({ projectAbbreviation: 'ABC' }),
    }) as unknown as ProposalDocument;

  beforeEach(async () => {
    jest.clearAllMocks();
    putObject.mockResolvedValue({});
    jest.spyOn(minio, 'Client').mockReturnValue({ putObject } as unknown as minio.Client);

    antivirusService = {
      assertFileIsAcceptable: jest.fn().mockResolvedValue({ scanned: true }),
      assertFilesAreAcceptable: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProposalPdfService,
        StorageService,
        { provide: getModelToken(Proposal.name), useValue: proposalModel },
        { provide: ConfigService, useValue: { get: (key: string) => S3_CONFIG[key] } },
        { provide: AntivirusService, useValue: antivirusService },
        {
          provide: PdfEngineService,
          useValue: { createProposalPdf: jest.fn().mockResolvedValue(Buffer.from('%PDF')) },
        },
        { provide: SchedulerRegistry, useValue: { addTimeout: jest.fn() } },
        { provide: FeasibilityService, useValue: { getQueryContentById: jest.fn() } },
        { provide: AdminConfigService, useValue: { getDataPrivacyConfig: jest.fn().mockResolvedValue([]) } },
        { provide: FormDefinitionService, useValue: { getReleasedVersion: jest.fn() } },
        { provide: DataSourceConfigService, useValue: { findByKey: jest.fn() } },
      ],
    }).compile();

    pdfService = module.get(ProposalPdfService);
    storageService = module.get(StorageService);
    feasibilityService = module.get(FeasibilityService);

    // PDF rendering itself is covered elsewhere; these tests are about what the gate sees.
    jest.spyOn(pdfService, 'createPrivacyTextForUsage').mockResolvedValue([]);
    jest.spyOn(pdfService, 'createPdfBuffer').mockResolvedValue(Buffer.from('%PDF-1.7'));

    jest.spyOn(global, 'setTimeout').mockImplementation(((callback: () => Promise<void>) => {
      scheduledTask = callback;
      return 0 as unknown as NodeJS.Timeout;
    }) as never);
  });

  afterEach(() => jest.restoreAllMocks());

  it('stores the generated PDF without submitting it to the scanner', async () => {
    const document = proposalDocument();

    await pdfService.createProposalPdf(document, user);
    await scheduledTask();

    expect(antivirusService.assertFileIsAcceptable).not.toHaveBeenCalled();
    expect(putObject).toHaveBeenCalledTimes(1);
    expect(proposalModel.updateOne).toHaveBeenCalledTimes(1);
    expect(document.save).not.toHaveBeenCalled();
  });

  it('does not mark the generated PDF as kept unscanned, because the gate never applied to it', async () => {
    await pdfService.createProposalPdf(proposalDocument(), user);
    await scheduledTask();

    const [, , , , metadata] = putObject.mock.calls[0];
    expect(metadata).not.toHaveProperty('unscanned');
  });

  it('stores the feasibility query export without submitting it to the scanner', async () => {
    feasibilityService.getQueryContentById.mockResolvedValue({ query: 'content' });
    const proposal = {
      _id: 'proposalId',
      userProject: {
        feasibility: {},
        cohorts: { selectedCohorts: [{ feasibilityQueryId: 1, label: 'cohort', isManualUpload: false }] },
      },
    } as unknown as ProposalDocument;

    await pdfService.fetchAndGenerateFeasibilityPdf(proposal, user);

    expect(antivirusService.assertFileIsAcceptable).not.toHaveBeenCalled();
    expect(putObject).toHaveBeenCalledTimes(1);
  });

  it('still scans a file that came from a client, so the exclusion is about the file and not the path', async () => {
    const uploaded = {
      fieldname: 'file',
      originalname: 'appendix.pdf',
      mimetype: SupportedMimetype.Pdf,
      buffer: Buffer.from('%PDF'),
      size: 4,
    } as Express.Multer.File;

    await storageService.uploadFile('blob', uploaded, user);

    expect(antivirusService.assertFileIsAcceptable).toHaveBeenCalledTimes(1);
  });
});
