import { BadRequestException } from '@nestjs/common';
import { uploadedFile, workbookWith } from 'src/modules/config-template/__tests__/template-fixture';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import * as checkUploadUtil from 'src/shared/utils/check-upload.util';
import { DataHolderImportService } from '../data-holder-import.service';
import { DataHolderImportResult } from '../dto/data-holder.dto';
import { DataHolderSource } from '../schema/data-holder.schema';

const COLUMNS = ['Name (English)', 'Name (German)', 'Note'];

describe('DataHolderImportService (FDPG-26)', () => {
  const model = { find: jest.fn(), insertMany: jest.fn() };
  const antivirusService = { assertFileIsAcceptable: jest.fn() };
  const service = new DataHolderImportService(model as never, antivirusService as never);
  let checkUpload: jest.SpyInstance;

  const xlsx = async (rows: string[][], columns = COLUMNS) =>
    uploadedFile(await workbookWith(columns, rows), 'holders.xlsx', SupportedMimetype.MsExcelX);

  beforeEach(() => {
    jest.resetAllMocks();
    checkUpload = jest.spyOn(checkUploadUtil, 'checkUpload').mockResolvedValue(undefined);
    antivirusService.assertFileIsAcceptable.mockResolvedValue({ scanned: false });
    model.find.mockReturnValue({
      lean: jest.fn().mockResolvedValue([{ name: { en: 'University Hospital Leipzig', de: 'UKL' } }]),
    });
    model.insertMany.mockResolvedValue([]);
  });

  afterAll(() => checkUpload.mockRestore());

  it('runs the strict upload check and the scan gate for its own purpose', async () => {
    const file = await xlsx([['Jena', '', '']]);
    await service.import(file, true);
    expect(checkUpload).toHaveBeenCalledWith(expect.anything(), file, ConfigUpload.DataHolderImport, expect.any(String));
    expect(antivirusService.assertFileIsAcceptable).toHaveBeenCalledWith(
      file,
      expect.objectContaining({ purpose: ConfigUpload.DataHolderImport }),
    );
  });

  it('the preview says what each row becomes and stores nothing', async () => {
    const result = await service.import(
      await xlsx([
        ['university hospital  leipzig', '', ''],
        ['Jena', 'Universität Jena', 'note'],
        ['', 'universität jena', ''],
      ]),
      true,
    );

    expect(result.rows.map((row) => row.result)).toEqual([
      DataHolderImportResult.InList,
      DataHolderImportResult.New,
      DataHolderImportResult.RepeatedInFile,
    ]);
    expect(result).toEqual(expect.objectContaining({ preview: true, added: 1, skipped: 2, scanned: false }));
    expect(model.insertMany).not.toHaveBeenCalled();
  });

  it('stores the new rows with the source "Import", the file name and the scan result', async () => {
    await service.import(await xlsx([['Jena', 'Universität Jena', 'note']]), false);
    expect(model.insertMany).toHaveBeenCalledWith(
      [
        {
          name: { en: 'Jena', de: 'Universität Jena' },
          note: 'note',
          source: DataHolderSource.Import,
          importFileName: 'holders.xlsx',
          importScanned: false,
        },
      ],
      { ordered: true },
    );
  });

  it('refuses a file without name columns and names its columns', async () => {
    const error = await service
      .import(await xlsx([['Leipzig', 'Contributor']], ['Organisation', 'Role']), true)
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse()).toEqual(
      expect.objectContaining({ problem: 'NO_NAME_COLUMNS', columns: ['Organisation', 'Role'] }),
    );
  });

  it('refuses a file with no rows, and no file at all', async () => {
    await expect(service.import(await xlsx([]), true)).rejects.toThrow(BadRequestException);
    await expect(service.import(undefined, true)).rejects.toThrow('No file uploaded');
  });

  it('stores nothing when the upload check refuses the file', async () => {
    checkUpload.mockRejectedValue(new BadRequestException('mismatch'));
    await expect(service.import(await xlsx([['Jena', '', '']]), false)).rejects.toThrow('mismatch');
    expect(model.insertMany).not.toHaveBeenCalled();
  });
});
