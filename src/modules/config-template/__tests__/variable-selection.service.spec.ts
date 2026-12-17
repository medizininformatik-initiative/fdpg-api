import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { model, Schema } from 'mongoose';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { ProposalStatus } from 'src/modules/proposal/enums/proposal-status.enum';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import { ApplicationUpload } from 'src/shared/enums/upload-purpose.enum';
import { FDPG_TEMPLATE_COLUMNS } from '../import/template-format';
import { VariableSelectionService } from '../service/variable-selection.service';
import { csvWith, workbookWith } from './template-fixture';

const PROPOSAL_ID = '65d000000000000000000001';
const USER = { userId: 'researcher' } as never;

const COLUMNS = [...FDPG_TEMPLATE_COLUMNS];
const MARKED_CSV = csvWith(COLUMNS, [
  ['Age', 'Years at the time of the visit', 'x'],
  ['Sex', 'Administrative sex', ''],
]);

const uploaded = (buffer: Buffer = MARKED_CSV, originalname = 'marked.csv') =>
  ({
    fieldname: 'file',
    originalname,
    mimetype: originalname.endsWith('.csv') ? SupportedMimetype.Csv : SupportedMimetype.MsExcelX,
    buffer,
    size: buffer.length,
  }) as Express.Multer.File;

const releasedTemplate = (version = 2, fdpgFormat = true) => ({
  dataSourceKey: 'GEMTEX',
  version,
  fileName: 'variables.xlsx',
  fileSize: 2048,
  mimetype: SupportedMimetype.MsExcelX,
  fdpgFormat,
  columns: fdpgFormat ? COLUMNS : ['Variable', 'Comment'],
  releasedAt: new Date('2026-12-15T08:00:00Z'),
});

/** The code a refusal carries, which is what page 3 turns into its own message. */
const codeOf = (error: unknown): string | undefined =>
  error instanceof ValidationException ? error.validationErrors[0]?.code : undefined;

const refusalOf = async (promise: Promise<unknown>): Promise<string | undefined> => {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return codeOf(error);
  }
};

const markedFile = (templateVersion = 2) => ({
  fileName: 'marked.xlsx',
  fileSize: 1,
  mimetype: SupportedMimetype.MsExcelX,
  blobName: 'proposal/p/VARIABLE_SELECTION_FILE/old',
  templateVersion,
  uploadedAt: new Date('2026-12-15T09:00:00Z'),
});

describe('VariableSelectionService', () => {
  const proposalCrudService = { findDocument: jest.fn(), replaceVariableFile: jest.fn() };
  const configTemplateService = { findReleased: jest.fn() };
  const storageService = { uploadFile: jest.fn(), deleteBlob: jest.fn(), getObject: jest.fn() };
  const service = new VariableSelectionService(
    proposalCrudService as never,
    configTemplateService as never,
    storageService as never,
  );

  /**
   * An application document with one configured part, as the proposal module hands it over. The stored part is
   * also what the atomic write finds as the file held before.
   */
  const proposal = (part: Record<string, unknown> = {}, status = ProposalStatus.Draft) => {
    proposalCrudService.replaceVariableFile.mockResolvedValue({ previous: part.variableFile });
    return {
      status,
      configuredDataSources: [{ key: 'GEMTEX', formVersion: 1, answers: {}, ...part }],
      markModified: jest.fn(),
      save: jest.fn().mockResolvedValue(undefined),
    };
  };

  /** The file reference the upload wrote, through the one atomic write. */
  const writtenFile = () => proposalCrudService.replaceVariableFile.mock.calls[0]?.[2];

  /** A refused file was stored for the check and the scan, then deleted, and the application was never written. */
  const expectStoredAndDeleted = () => {
    const [blobName] = storageService.uploadFile.mock.calls[0];
    expect(storageService.deleteBlob).toHaveBeenCalledWith(blobName);
    expect(proposalCrudService.replaceVariableFile).not.toHaveBeenCalled();
  };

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
      // Only the part's file is written, atomically and only while the application is being written (S4).
      expect(proposalCrudService.replaceVariableFile).toHaveBeenCalledWith(
        PROPOSAL_ID,
        'GEMTEX',
        expect.objectContaining({ blobName, templateVersion: 2, markedCount: 1 }),
        [ProposalStatus.Draft, ProposalStatus.Rework],
      );
      expect(document.save).not.toHaveBeenCalled();
    });

    it('checks and scans the file before reading it (S8)', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());
      storageService.uploadFile.mockRejectedValue(new BadRequestException('content does not match'));
      const macros = await workbookWith(COLUMNS, [['Age', 'Years', 'x']], { macros: true });

      await expect(service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(macros, 'marked.xlsx'), USER)).rejects.toThrow(
        'content does not match',
      );
      expect(proposalCrudService.replaceVariableFile).not.toHaveBeenCalled();
    });

    it('says the file was scanned only when the scan ran (S2)', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());
      storageService.uploadFile.mockResolvedValue({ scanned: true });
      const scanned = await service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER);
      expect([scanned.file?.scanned, writtenFile().unscanned]).toEqual([true, false]);

      proposalCrudService.replaceVariableFile.mockClear();
      storageService.uploadFile.mockResolvedValue({ scanned: false });
      const kept = await service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER);
      expect([kept.file?.scanned, writtenFile().unscanned]).toEqual([false, true]);
    });

    it('never says a file was scanned when it was stored before the flag existed', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal({ variableFile: markedFile() }));
      const page = await service.find(PROPOSAL_ID, 'GEMTEX', USER);
      expect(page.file?.scanned).toBe(false);
    });

    it('deletes the new file when the application left the editable statuses meanwhile', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal({ variableFile: markedFile() }));
      proposalCrudService.replaceVariableFile.mockResolvedValue(null);

      await expect(service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER)).rejects.toThrow(ConflictException);

      const [blobName] = storageService.uploadFile.mock.calls[0];
      expect(storageService.deleteBlob).toHaveBeenCalledWith(blobName);
      expect(storageService.deleteBlob).not.toHaveBeenCalledWith('proposal/p/VARIABLE_SELECTION_FILE/old');
    });

    it('removes the file the part held at the moment of the write, not the one it was loaded with', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal({ variableFile: markedFile() }));
      proposalCrudService.replaceVariableFile.mockResolvedValue({
        previous: { ...markedFile(), blobName: 'proposal/p/VARIABLE_SELECTION_FILE/newer' },
      });

      await service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER);

      expect(storageService.deleteBlob).toHaveBeenCalledWith('proposal/p/VARIABLE_SELECTION_FILE/newer');
      expect(storageService.deleteBlob).toHaveBeenCalledTimes(1);
    });

    it('removes the file it replaced', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal({ variableFile: markedFile() }));
      await service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER);
      expect(storageService.deleteBlob).toHaveBeenCalledWith('proposal/p/VARIABLE_SELECTION_FILE/old');
    });

    it('keeps how many rows the file marks and the rows themselves', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());

      const page = await service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER);

      expect(page.file?.markedCount).toBe(1);
      expect(page.file?.markedRows).toEqual([{ item: 'Age', description: 'Years at the time of the visit' }]);
    });

    it('reads a workbook as well as a text file', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());
      const workbook = await workbookWith(COLUMNS, [
        ['Age', 'Years', 'x'],
        ['Sex', 'Sex', 'x'],
      ]);

      const page = await service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(workbook, 'marked.xlsx'), USER);

      expect(page.file?.markedCount).toBe(2);
    });

    // The data source's own template is opened on upload; the researcher's was not, so a macro workbook
    // renamed to .xlsx reached the application.
    it('refuses a workbook with macros and keeps nothing', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());
      const macros = await workbookWith(COLUMNS, [['Age', 'Years', 'x']], { macros: true });

      const code = await refusalOf(service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(macros, 'marked.xlsx'), USER));

      expect(code).toBe(BadRequestError.VariableFileHasMacros);
      expectStoredAndDeleted();
    });

    it('refuses a file whose columns do not match the released template', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());
      const own = csvWith(['Variable', 'Comment'], [['age', 'years']]);

      const code = await refusalOf(service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(own), USER));

      expect(code).toBe(BadRequestError.VariableFileColumnsDoNotMatch);
      expectStoredAndDeleted();
    });

    it('takes a file that carries the template columns and more', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());
      const wider = csvWith([...COLUMNS, 'Note'], [['Age', 'Years', 'x', 'from the chart']]);

      await expect(service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(wider), USER)).resolves.toMatchObject({
        file: { markedCount: 1 },
      });
    });

    it('refuses a file in the template format that marks nothing', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());
      const nothing = csvWith(COLUMNS, [['Age', 'Years', '  ']]);

      const code = await refusalOf(service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(nothing), USER));

      expect(code).toBe(BadRequestError.VariableFileNothingMarked);
      expectStoredAndDeleted();
    });

    // A template in the data source's own layout says nothing about what a marked file should look like.
    it('checks neither the columns nor the marks against a template in the data source own layout', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());
      configTemplateService.findReleased.mockResolvedValue(releasedTemplate(2, false));
      const anything = csvWith(['Whatever'], [['something']]);

      const page = await service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(anything), USER);

      expect([page.file?.markedCount, page.file?.markedRows]).toEqual([undefined, undefined]);
      expect(storageService.uploadFile).toHaveBeenCalled();
    });

    // An unreadable container has passed the malware scan; the only thing FDPG could not do is read it.
    it('keeps a file it could read no header row in, with no count', async () => {
      proposalCrudService.findDocument.mockResolvedValue(proposal());
      const empty = uploaded(Buffer.from('\n\n'));

      const page = await service.upload(PROPOSAL_ID, 'GEMTEX', empty, USER);

      expect(page.file?.markedCount).toBeUndefined();
      expect(storageService.uploadFile).toHaveBeenCalled();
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
    expect(proposalCrudService.replaceVariableFile).toHaveBeenCalledWith(PROPOSAL_ID, 'GEMTEX', undefined, [
      ProposalStatus.Draft,
      ProposalStatus.Rework,
    ]);
    expect(document.save).not.toHaveBeenCalled();
  });

  /**
   * The proposal module hands over a Mongoose document, whose parts are subdocuments. A spread copy of a
   * subdocument keeps none of its fields, so these tests use real subdocuments, not plain objects.
   */
  describe('with the parts as Mongoose subdocuments', () => {
    const SpecProposal = model(
      'VariableSelectionSpecProposal',
      new Schema({
        status: String,
        configuredDataSources: [
          new Schema({ key: String, variableFile: { type: Object } }, { _id: false, minimize: false }),
        ],
      }),
    );
    const documentWith = (variableFile?: ReturnType<typeof markedFile>) => {
      proposalCrudService.replaceVariableFile.mockResolvedValue({ previous: variableFile });
      return new SpecProposal({
        status: ProposalStatus.Draft,
        configuredDataSources: [{ key: 'GEMTEX', variableFile }],
      });
    };

    it('still shows the released template after the file is removed', async () => {
      proposalCrudService.findDocument.mockResolvedValue(documentWith(markedFile()));

      const page = await service.remove(PROPOSAL_ID, 'GEMTEX', USER);

      expect(configTemplateService.findReleased).toHaveBeenCalledWith('GEMTEX');
      expect([page.key, page.template?.version, page.file]).toEqual(['GEMTEX', 2, undefined]);
    });

    it('names the data source in the answer to an upload', async () => {
      proposalCrudService.findDocument.mockResolvedValue(documentWith());

      const page = await service.upload(PROPOSAL_ID, 'GEMTEX', uploaded(), USER);

      expect([page.key, page.template?.version, page.file?.fileName]).toEqual(['GEMTEX', 2, 'marked.csv']);
    });

    it('shows the template and the file the application holds', async () => {
      proposalCrudService.findDocument.mockResolvedValue(documentWith(markedFile()));

      const page = await service.find(PROPOSAL_ID, 'GEMTEX', USER);

      expect([page.key, page.template?.version, page.file?.fileName]).toEqual(['GEMTEX', 2, 'marked.xlsx']);
    });
  });

  it('removes nothing when the application left the editable statuses meanwhile', async () => {
    proposalCrudService.findDocument.mockResolvedValue(proposal({ variableFile: markedFile() }));
    proposalCrudService.replaceVariableFile.mockResolvedValue(null);

    await expect(service.remove(PROPOSAL_ID, 'GEMTEX', USER)).rejects.toThrow(ConflictException);
    expect(storageService.deleteBlob).not.toHaveBeenCalled();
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
    proposalCrudService.replaceVariableFile.mockRejectedValue(new Error('write failed'));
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
