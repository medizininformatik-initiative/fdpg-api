import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import mongoose, { Document } from 'mongoose';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { PublicStorageService } from 'src/modules/storage';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { ReportUpdateDto } from '../../dto/proposal/report.dto';
import { ProposalType } from '../../enums/proposal-type.enum';
import { UseCaseUpload } from '../../enums/upload-type.enum';
import { Proposal } from '../../schema/proposal.schema';
import { ReportSchema } from '../../schema/sub-schema/report.schema';
import { RegistrationFormCrudService } from '../registration-form-crud.service';
import { RegistrationFormReportService } from '../registration-form-report.service';

const user = {
  userId: 'userId',
  miiLocation: 'UKL',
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

/**
 * The registration is a stored document, and the update path edits one of its subdocuments. These
 * tests use the real report sub-schema instead of a hand-written object, because the defect they
 * cover is in how Mongoose subdocuments behave and a plain object cannot show it.
 */
const RegistrationSchema = new mongoose.Schema({
  projectAbbreviation: String,
  reports: { type: [ReportSchema], default: [] },
});

const RegistrationModel = mongoose.model('RegistrationForReportUpdate', RegistrationSchema);

describe('RegistrationFormReportService report subdocument updates', () => {
  let service: RegistrationFormReportService;
  let publicStorageService: jest.Mocked<PublicStorageService>;
  let registrationFormCrudService: jest.Mocked<RegistrationFormCrudService>;

  const proposal = {
    _id: 'proposalId',
    projectAbbreviation: 'TEST-001',
    type: ProposalType.ApplicationForm,
    registerFormId: 'registrationId',
  } as unknown as Proposal;

  let registration: Document & { projectAbbreviation: string; reports: any[] };

  const storedUploads = () => registration.reports[0].uploads.map((upload) => upload.blobName);
  const keptUploadId = () => registration.reports[0].uploads[0]._id.toString();
  const droppedUploadId = () => registration.reports[0].uploads[1]._id.toString();
  const reportId = () => registration.reports[0]._id.toString();

  const updateDto = (keepUploads: string[]): ReportUpdateDto =>
    Object.assign(new ReportUpdateDto(), {
      title: 'Updated title',
      content: 'Updated content',
      keepUploads,
    });

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    registration = new RegistrationModel({
      projectAbbreviation: 'TEST-REG-001',
      reports: [
        {
          title: 'Original title',
          content: 'Original content',
          uploads: [
            {
              fileName: 'kept.pdf',
              blobName: 'kept-blob',
              fileSize: 10,
              mimetype: 'application/pdf',
              type: UseCaseUpload.ReportUpload,
            },
            {
              fileName: 'dropped.pdf',
              blobName: 'dropped-blob',
              fileSize: 10,
              mimetype: 'application/pdf',
              type: UseCaseUpload.ReportUpload,
            },
          ],
        },
      ],
    }) as typeof registration;
    jest.spyOn(registration, 'save').mockImplementation(async () => registration);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RegistrationFormReportService,
        {
          provide: PublicStorageService,
          useValue: {
            uploadFile: jest.fn().mockResolvedValue(undefined),
            getPublicUrl: jest.fn().mockImplementation(async (blobName: string) => `https://public/${blobName}`),
            deleteManyBlobs: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: RegistrationFormCrudService,
          useValue: {
            checkProposalType: jest.fn().mockReturnValue(true),
            getRegistration: jest.fn().mockResolvedValue(registration),
            setRegistrationOutOfSync: jest.fn().mockResolvedValue(undefined),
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

    service = module.get(RegistrationFormReportService);
    publicStorageService = module.get(PublicStorageService);
    registrationFormCrudService = module.get(RegistrationFormCrudService);
  });

  afterEach(() => jest.restoreAllMocks());

  it('keeps the stored attachments of an ordinary update that adds nothing', async () => {
    const dto = updateDto([keptUploadId(), droppedUploadId()]);

    await service.handleReportUpdate(proposal, reportId(), dto, [], user);

    expect(storedUploads()).toEqual(['kept-blob', 'dropped-blob']);
    expect(registration.reports[0].title).toBe('Updated title');
    expect(registration.reports[0].content).toBe('Updated content');
    expect(registration.save).toHaveBeenCalled();
    expect(publicStorageService.deleteManyBlobs).not.toHaveBeenCalled();
  });

  it('keeps a newly added attachment alongside the stored ones', async () => {
    const dto = updateDto([keptUploadId(), droppedUploadId()]);

    await service.handleReportUpdate(proposal, reportId(), dto, [fileOf('added.pdf')], user);

    expect(publicStorageService.uploadFile).toHaveBeenCalledTimes(1);
    expect(storedUploads()).toHaveLength(3);
    expect(registration.reports[0].uploads[2].fileName).toBe('added.pdf');
    expect(registration.reports[0].uploads[2].owner.id).toBe('userId');
  });

  it('removes only the attachments the caller dropped, in storage and in the document', async () => {
    const dto = updateDto([keptUploadId()]);

    await service.handleReportUpdate(proposal, reportId(), dto, [], user);

    expect(publicStorageService.deleteManyBlobs).toHaveBeenCalledWith(['dropped-blob']);
    expect(storedUploads()).toEqual(['kept-blob']);
  });

  it('replaces an attachment by dropping one and adding another in the same update', async () => {
    const dto = updateDto([keptUploadId()]);

    await service.handleReportUpdate(proposal, reportId(), dto, [fileOf('replacement.pdf')], user);

    expect(publicStorageService.deleteManyBlobs).toHaveBeenCalledWith(['dropped-blob']);
    expect(storedUploads()).toHaveLength(2);
    expect(registration.reports[0].uploads[1].fileName).toBe('replacement.pdf');
  });

  it('returns the attachments with their public download URLs', async () => {
    const dto = updateDto([keptUploadId(), droppedUploadId()]);

    const result = await service.handleReportUpdate(proposal, reportId(), dto, [fileOf('added.pdf')], user);

    expect(result.title).toBe('Updated title');
    expect(result.uploads).toHaveLength(3);
    expect(result.uploads.map((upload) => upload.fileName)).toEqual(['kept.pdf', 'dropped.pdf', 'added.pdf']);
    expect(result.uploads[0].downloadUrl).toBe('https://public/kept-blob');
  });

  it('does not write the transient download URL back to the registration', async () => {
    const dto = updateDto([keptUploadId(), droppedUploadId()]);

    await service.handleReportUpdate(proposal, reportId(), dto, [], user);

    expect(registration.reports[0].uploads[0].toObject()).not.toHaveProperty('downloadUrl');
  });

  it('leaves the registration untouched when the report is not part of it', async () => {
    const dto = updateDto([]);

    const result = await service.handleReportUpdate(proposal, new mongoose.Types.ObjectId().toString(), dto, [], user);

    expect(result).toBeUndefined();
    expect(storedUploads()).toEqual(['kept-blob', 'dropped-blob']);
    expect(registration.save).not.toHaveBeenCalled();
    expect(registrationFormCrudService.setRegistrationOutOfSync).not.toHaveBeenCalled();
  });
});
