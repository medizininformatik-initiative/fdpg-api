import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AntivirusService } from 'src/modules/antivirus/antivirus.service';
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { CheckableFile, checkUpload } from 'src/shared/utils/check-upload.util';
import { DataHolderImportDto, DataHolderImportResult, DataHolderImportRowDto } from './dto/data-holder.dto';
import { HolderFileContent, readHolderFile } from './import/holder-file';
import { DataHolder, DataHolderDocument, DataHolderSource } from './schema/data-holder.schema';

/** Names the upload in the log; the file is read into the list and never stored as an object. */
const IMPORT_OBJECT_NAME = 'data-holder-import';

/** The longest file name kept with an imported data holder. */
const MAX_FILE_NAME_CHARS = 255;

/** Names are compared with their case and their runs of whitespace ignored, as `findByName` does. */
const nameKey = (value: string | undefined): string | undefined =>
  value ? value.replace(/\s+/g, ' ').trim().toLowerCase() : undefined;

/**
 * Admin imports data holders into the shared list from a spreadsheet (FDPG-26; prototype `/admin/holders`). The
 * preview reads the file and says what each row becomes; the import stores the new rows with the source "Import"
 * and the file name. A name already in the list, in English or German and ignoring case, is skipped.
 *
 * This is a new upload path: the shared upload check runs in strict mode (a type mismatch is refused, S8), and the
 * scan gate decides; while scanning is off (decision 11) every imported data holder records that its file was not
 * scanned.
 */
@Injectable()
export class DataHolderImportService {
  private readonly logger = new Logger(DataHolderImportService.name);

  constructor(
    @InjectModel(DataHolder.name) private readonly dataHolderModel: Model<DataHolderDocument>,
    private readonly antivirusService: AntivirusService,
  ) {}

  async import(file: CheckableFile | undefined, preview: boolean): Promise<DataHolderImportDto> {
    if (!file?.buffer?.length) {
      throw new BadRequestException('No file uploaded');
    }
    await checkUpload(this.logger, file, ConfigUpload.DataHolderImport, IMPORT_OBJECT_NAME);
    const scan = await this.antivirusService.assertFileIsAcceptable(file, {
      context: IMPORT_OBJECT_NAME,
      purpose: ConfigUpload.DataHolderImport,
    });

    const content = await readHolderFile(file.buffer);
    this.refuseUnusable(content);

    const fileName = (file.originalname || 'import').trim().slice(0, MAX_FILE_NAME_CHARS);
    const rows = await this.classify(content);
    const fresh = rows.filter((row) => row.result === DataHolderImportResult.New);

    if (!preview && fresh.length) {
      await this.dataHolderModel.insertMany(
        fresh.map((row) => ({
          name: row.name,
          note: row.note,
          source: DataHolderSource.Import,
          importFileName: fileName,
          importScanned: scan.scanned,
        })),
        { ordered: true },
      );
    }

    return {
      fileName,
      preview,
      rows,
      added: fresh.length,
      skipped: rows.length - fresh.length,
      truncated: content.truncated,
      scanned: scan.scanned,
    };
  }

  /** A file that cannot be read, or has no name column, is refused with the reason and the columns it has. */
  private refuseUnusable(content: HolderFileContent): void {
    if (content.problem === 'UNREADABLE') {
      throw new BadRequestException({
        statusCode: 400,
        message: 'The file cannot be read: use a .xlsx without macros or a .csv',
        problem: content.problem,
      });
    }
    if (content.problem === 'NO_NAME_COLUMNS') {
      throw new BadRequestException({
        statusCode: 400,
        message: 'The first row must hold the columns "Name (English)" and "Name (German)"; "Note" is optional',
        problem: content.problem,
        columns: content.columns,
      });
    }
    if (!content.rows.length) {
      throw new BadRequestException({
        statusCode: 400,
        message: 'The file has no row with a name below the first row',
        problem: 'NO_ROWS',
        columns: content.columns,
      });
    }
  }

  /** What each row becomes: new, already in the list, or a repeat of an earlier row of the file. */
  private async classify(content: HolderFileContent): Promise<DataHolderImportRowDto[]> {
    const existing = await this.dataHolderModel.find({}, { name: 1 }).lean();
    const known = new Set<string>();
    for (const holder of existing) {
      [nameKey(holder.name?.en), nameKey(holder.name?.de)].filter(Boolean).forEach((key) => known.add(key));
    }
    const seen = new Set<string>();

    return content.rows.map((row) => {
      const keys = [nameKey(row.en), nameKey(row.de)].filter(Boolean);
      let result = DataHolderImportResult.New;
      if (keys.some((key) => known.has(key))) {
        result = DataHolderImportResult.InList;
      } else if (keys.some((key) => seen.has(key))) {
        result = DataHolderImportResult.RepeatedInFile;
      }
      keys.forEach((key) => seen.add(key));
      return { line: row.line, name: { en: row.en, de: row.de }, note: row.note, result };
    });
  }
}
