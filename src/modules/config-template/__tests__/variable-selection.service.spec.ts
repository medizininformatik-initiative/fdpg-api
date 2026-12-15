import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ProposalStatus } from 'src/modules/proposal/enums/proposal-status.enum';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { ApplicationUpload } from 'src/shared/enums/upload-purpose.enum';
import { VariableSelectionService } from '../service/variable-selection.service';

const PROPOSAL_ID = '65d000000000000000000001';
const USER = { userId: 'researcher' } as never;

const uploaded = () =>
  ({
    fieldname: 'file',
    originalname: 'marked.xlsx',
    mimetype: SupportedMimetype.MsExcelX,
    buffer: Buffer.from('x'),
    size: 1,
  }) as Express.Multer.File;

const releasedTemplate = (version = 2) => ({
  dataSourceKey: 'GEMTEX',
  version,
  fileName: 'variables.xlsx',
  fileSize: 2048,
  mimetype: SupportedMimetype.MsExcelX,
  fdpgFormat: true,
  releasedAt: new Date('2026-12-15T08:00:00Z'),
});

const markedFile = (templateVersion = 2) => ({
  fileName: 'marked.xlsx',
  fileSize: 1,
  mimetype: SupportedMimetype.MsExcelX,
  blobName: 'proposal/p/VARIABLE_SELECTION_FILE/old',
  templateVersion,
  uploadedAt: new Date('2026-12-15T09:00:00Z'),
});

describe('VariableSelectionService', () => {
  const proposalCrudService = { findDocument: jest.fn() };
  const configTemplateService = { findReleased: jest.fn() };
  const storageService = { uploadFile: jest.fn(), deleteBlob: jest.fn(), getObject: jest.fn() };
  const service = new VariableSelectionService(
    proposalCrudService as never,
    configTemplateService as never,
    storageService as never,
  );

  /** An application document with one configured part, as the proposal module hands it over. */
  const proposal = (part: Record<string, unknown> = {}, status = ProposalStatus.Draft) => ({
    status,
    configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {}, ...part }],
    markModified: jest.fn(),
    save: jest.fn().mockResolvedValue(undefined),
  });

  beforeEach(() => {
    jest.resetAllMocks();
    configTemplateService.findReleased.mockResolvedValue(releasedTemplate());
    storageService.uploadFile.mockResolvedValue(undefined);
    storageService.deleteBlob.mockResolvedValue(undefined);
  });

  it('refuses an application that does not hold the data source', async () => {
    proposalCrudService.findDocument.mockResolvedValue({ configuredDataSources: [] });
    await expect(service.find(PROPOSAL_ID, 'GEMTEX', USER)).rejects.toThrow(NotFoundException);
  });

  it('normalises the key before looking for the part', async () => {
    proposalCrudService.findDocument.mockResolvedValue(proposal());
    await expect(service.find(PROPOSAL_ID, ' gemtex ', USER)).resolves.toMatchObject({ key: 'GEMTEX' });
  });

  it('shows the released template and no file while the researcher has uploaded none', async () => {
    proposalCrudService.findDocument.mockResolvedValue(proposal());
    const page = await service.find(PROPOSAL_ID, 'GEMTEX', USER);
    expect([page.template?.version, page.file, page.outdated]).toEqual([2, undefined, false]);
  });

  describe('upload', () => {
    it('records the released template version and stores the file through the shared check', async () => {
      const document = proposal();
      proposalCrudService.findDocument.mockResolvedValue(document);

      const page = await service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER);

      const [blobName, , , purpose] = storageService.uploadFile.mock.calls[0];
      expect([blobName.startsWith(`proposal/${PROPOSAL_ID}/VARIABLE_SELECTION_FILE/`), purpose]).toEqual([
        true,
        ApplicationUpload.VariableSelectionFile,
      ]);
      expect(blobName).not.toContain('GEMTEX');
      expect(page.file?.templateVersion).toBe(2);
      expect(document.save).toHaveBeenCalled();
    });

    it('removes the file it replaced', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal({ variableFile: markedFile() }));
      await service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER);
      expect(storageService.deleteBlob).toHaveBeenCalledWith('proposal/p/VARIABLE_SELECTION_FILE/old');
    });

    it('is refused while the data source has no released template', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());
      configTemplateService.findReleased.mockResolvedValue(undefined);
      await expect(service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER)).rejects.toThrow(ConflictException);
      expect(storageService.uploadFile).not.toHaveBeenCalled();
    });
  });

  it('warns about a file made from an older template version instead of refusing it', async () => {
    proposalCrudService.findDocument.mockResolvedValue(proposal({ variableFile: markedFile(1) }));
    const page = await service.find(PROPOSAL_ID, 'GEMTEX', USER);
    expect([page.file?.templateVersion, page.template?.version, page.outdated]).toEqual([1, 2, true]);
  });

  it('removes the marked file and the stored object', async () => {
    const document = proposal({ variableFile: markedFile() });
    proposalCrudService.findDocument.mockResolvedValue(document);

    const page = await service.remove(PROPOSAL_ID, 'GEMTEX', USER);

    expect(page.file).toBeUndefined();
    expect(storageService.deleteBlob).toHaveBeenCalledWith('proposal/p/VARIABLE_SELECTION_FILE/old');
    expect(document.save).toHaveBeenCalled();
  });

  it('has nothing to download while no file was uploaded', async () => {
    proposalCrudService.findDocument.mockResolvedValue(proposal());
    await expect(service.download(PROPOSAL_ID, 'GEMTEX', USER)).rejects.toThrow(NotFoundException);
  });

  describe('an application that is no longer being written', () => {
    it.each([ProposalStatus.FdpgCheck, ProposalStatus.Contracting, ProposalStatus.ReadyToArchive])(
      'refuses a new file while the application is %s',
      async (status) => {
        proposalCrudService.findDocument.mockResolvedValue(proposal({}, status));

        await expect(service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER)).rejects.toThrow(ForbiddenException);
        expect(storageService.uploadFile).not.toHaveBeenCalled();
      },
    );

    it('refuses to remove the file as well, so a handed-in application keeps what it was sent with', async () => {
      proposalCrudService.findDocument.mockResolvedValue(
        proposal({ variableFile: markedFile() }, ProposalStatus.FdpgCheck),
      );

      await expect(service.remove(PROPOSAL_ID, 'GEMTEX', USER)).rejects.toThrow(ForbiddenException);
      expect(storageService.deleteBlob).not.toHaveBeenCalled();
    });

    it('still shows what it holds', async () => {
      proposalCrudService.findDocument.mockResolvedValue(
        proposal({ variableFile: markedFile() }, ProposalStatus.FdpgCheck),
      );

      const page = await service.find(PROPOSAL_ID, 'GEMTEX', USER);

      expect(page.file?.templateVersion).toBe(2);
    });

    it('lets a researcher change it again while the application is in rework', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal({}, ProposalStatus.Rework));

      await expect(service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER)).resolves.toBeDefined();
    });
  });

  it('removes a file it stored when the application cannot be saved', async () => {
    const application = proposal();
    application.save.mockRejectedValue(new Error('write failed'));
    proposalCrudService.findDocument.mockResolvedValue(application);

    await expect(service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER)).rejects.toThrow('write failed');

    expect(storageService.deleteBlob).toHaveBeenCalledTimes(1);
  });

  // The marked file is never parsed, so the only thing standing between a .xls and the application is this.
  it('refuses the old .xls format even when it is declared as a text file', async () => {
    proposalCrudService.findDocument.mockResolvedValue(proposal());
    const xls = {
      ...uploaded(),
      originalname: 'marked.xls',
      mimetype: SupportedMimetype.Csv,
      buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]),
    } as Express.Multer.File;

    await expect(service.upload(PROPOSAL_ID, 'GEMTEX', xls, USER)).rejects.toThrow(BadRequestException);
    expect(storageService.uploadFile).not.toHaveBeenCalled();
  });
});
