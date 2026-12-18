import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { v4 as uuidv4 } from 'uuid';
import { ApplicationUpload } from 'src/shared/enums/upload-purpose.enum';
import { normalizeDataSourceKey } from 'src/shared/constants/data-source-key.constants';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import {
  ConfiguredDataSourcePart,
  ConfiguredVariableFile,
} from 'src/modules/proposal/schema/sub-schema/configured-data-source-part.schema';
import { ProposalStatus } from 'src/modules/proposal/enums/proposal-status.enum';
import { ProposalDocument } from 'src/modules/proposal/schema/proposal.schema';
import { ProposalCrudService } from 'src/modules/proposal/services/proposal-crud.service';
import { StorageService } from 'src/modules/storage/storage.service';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { ValidationErrorInfo } from 'src/shared/dto/validation/validation-error-info.dto';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import { OfferedTemplateDto } from '../dto/config-template.dto';
import { MarkedFileContent, readMarkedFile } from '../import/marked-file';
import { assertNotLegacyWorkbook, FDPG_TEMPLATE_COLUMNS } from '../import/template-format';
import { normalizeHeading } from '../import/spreadsheet-source';
import { VariableFileDto, VariableSelectionDto } from '../dto/variable-file.dto';
import { ConfigTemplateService, TemplateDownload } from './config-template.service';

/** Where a researcher's marked template lives. The path names the application, never the data source's key. */
const VARIABLE_FILE_PREFIX = (proposalId: string) => `proposal/${proposalId}/VARIABLE_SELECTION_FILE`;

/** While the application is being written its file can be replaced; a handed-in one keeps the file it was sent
 * with, because removing it deletes the stored file for good. */
const EDITABLE_STATUSES: readonly ProposalStatus[] = [ProposalStatus.Draft, ProposalStatus.Rework];

/** The column a researcher ticks, named in the refusal so they know where to look. */
const NEEDED_COLUMN = FDPG_TEMPLATE_COLUMNS[2];

/**
 * Page 3's Method A part of an application: what the researcher downloads, the marked file they upload again,
 * what FDPG read in it, and the template version the application keeps.
 *
 * A file is read before it is stored, and a file FDPG cannot use is refused with a code of its own rather than
 * kept. The checks that compare the file with the template run only where there is something to compare with:
 * a template in the data source's own layout, and a file whose header row could not be read, are taken as they
 * are, as the template upload takes a workbook it cannot open.
 */
@Injectable()
export class VariableSelectionService {
  private readonly logger = new Logger(VariableSelectionService.name);

  constructor(
    private readonly proposalCrudService: ProposalCrudService,
    private readonly configTemplateService: ConfigTemplateService,
    private readonly storageService: StorageService,
  ) {}

  /** What page 3 shows: the released template with its guidance, and the file the application already holds. */
  async find(proposalId: string, rawKey: string, user: IRequestUser): Promise<VariableSelectionDto> {
    const proposal = await this.proposalCrudService.findDocument(proposalId, user);
    const part = this.partOf(proposal, rawKey);
    return this.toDto(part.key, part.variableFile);
  }

  /**
   * Reads the marked template, refuses what FDPG cannot use, and stores the rest with the template version it
   * was made from. The shared upload check and the malware scan run before the file is read (S8); a file that
   * is then refused is deleted again. Only the part's file reference is written, atomically (S4).
   */
  async upload(
    proposalId: string,
    rawKey: string,
    file: Express.Multer.File | undefined,
    user: IRequestUser,
  ): Promise<VariableSelectionDto> {
    const proposal = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);
    this.assertEditable(proposal);
    const part = this.partOf(proposal, rawKey);
    if (!file?.buffer) {
      throw new BadRequestException('No file uploaded');
    }
    // Windows gives a .csv and a .xls the same type, so the old binary workbook is refused by its own bytes.
    assertNotLegacyWorkbook(file.buffer);
    const template = await this.configTemplateService.findReleased(part.key);
    if (!template) {
      throw new ConflictException(`${part.key} has no released template to mark`);
    }
    // The upload check and the scan run inside the store, before FDPG reads a byte of the content.
    const blobName = `${VARIABLE_FILE_PREFIX(proposalId)}/${uuidv4()}`;
    const scan = await this.storageService.uploadFile(blobName, file, user, ApplicationUpload.VariableSelectionFile);

    let variableFile: ConfiguredVariableFile;
    let replaced: Awaited<ReturnType<ProposalCrudService['replaceVariableFile']>>;
    try {
      const content = await readMarkedFile(file.buffer);
      const counted = this.assertUsable(content, template);
      variableFile = {
        fileName: file.originalname,
        fileSize: file.size ?? file.buffer.length,
        mimetype: file.mimetype as SupportedMimetype,
        blobName,
        templateVersion: template.version,
        uploadedAt: new Date(),
        markedCount: counted ? content.markedCount : undefined,
        markedRows: counted ? content.markedRows : undefined,
        unscanned: !scan?.scanned,
      };
      replaced = await this.proposalCrudService.replaceVariableFile(
        proposalId,
        part.key,
        variableFile,
        EDITABLE_STATUSES,
      );
    } catch (error) {
      // The application still points at the file it had, so the new one goes with the failure.
      await this.removeBlob(blobName);
      throw error;
    }
    if (!replaced) {
      await this.removeBlob(blobName);
      throw new ConflictException('The application changed while the file was uploaded; nothing was stored');
    }
    await this.removeBlob(replaced.previous?.blobName);

    return this.toDto(part.key, variableFile, template);
  }

  /** The marked file the application holds, as the researcher uploaded it. */
  async download(proposalId: string, rawKey: string, user: IRequestUser): Promise<TemplateDownload> {
    const proposal = await this.proposalCrudService.findDocument(proposalId, user);
    const file = this.partOf(proposal, rawKey).variableFile;
    if (!file) {
      throw new NotFoundException('This application holds no marked template');
    }
    const stream = await this.storageService.getObject(file.blobName);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    return { buffer: Buffer.concat(chunks), fileName: file.fileName, mimetype: file.mimetype };
  }

  /** Removes the marked file, so the researcher can upload another one. */
  async remove(proposalId: string, rawKey: string, user: IRequestUser): Promise<VariableSelectionDto> {
    const proposal = await this.proposalCrudService.findDocument(proposalId, user, undefined, true);
    this.assertEditable(proposal);
    const part = this.partOf(proposal, rawKey);
    const removed = await this.proposalCrudService.replaceVariableFile(
      proposalId,
      part.key,
      undefined,
      EDITABLE_STATUSES,
    );
    if (!removed) {
      throw new ConflictException('The application changed in the meantime; nothing was removed');
    }
    await this.removeBlob(removed.previous?.blobName);
    return this.toDto(part.key, undefined);
  }

  /**
   * Refuses what FDPG cannot use and says whether the marks were counted.
   *
   * A file FDPG could not read a header row in is kept as it is: it has nothing to compare with the template,
   * exactly as a workbook the template upload cannot open is kept with no columns.
   */
  private assertUsable(content: MarkedFileContent, template: OfferedTemplateDto): boolean {
    if (content.macros) {
      this.refuse(
        BadRequestError.VariableFileHasMacros,
        'Files with macros are not accepted. Save the file again as .xlsx without macros and upload it.',
      );
    }
    if (!template.fdpgFormat || content.columns.length === 0) {
      return false;
    }
    const present = new Set(content.columns.map(normalizeHeading));
    if (!template.columns.every((column) => present.has(normalizeHeading(column)))) {
      this.refuse(
        BadRequestError.VariableFileColumnsDoNotMatch,
        `The columns of this file do not match template version ${template.version}. Download the template ` +
          'again, mark what you need and upload that file.',
      );
    }
    // A file the reader stopped short in may carry marks it never saw, so only a file read to its end can be
    // said to hold none.
    if (content.markedCount === 0 && !content.truncated) {
      this.refuse(
        BadRequestError.VariableFileNothingMarked,
        `No row of this file is marked in the column "${NEEDED_COLUMN}". Mark the rows you need and upload ` +
          'the file again.',
      );
    }
    return true;
  }

  /** A refusal the web app can tell apart by its code rather than by the HTTP status. */
  private refuse(code: BadRequestError, message: string): never {
    throw new ValidationException([
      new ValidationErrorInfo({ constraint: 'markedVariableFile', message, property: 'file', code }),
    ]);
  }

  /** An application that has been handed in is read on page 3, never written. */
  private assertEditable(proposal: ProposalDocument): void {
    if (!EDITABLE_STATUSES.includes(proposal.status)) {
      throw new ForbiddenException('This application can no longer be changed');
    }
  }

  /** The application's part for this data source; 404 when the application does not hold it. */
  private partOf(proposal: ProposalDocument, rawKey: string): ConfiguredDataSourcePart {
    const key = normalizeDataSourceKey(rawKey);
    const part = (proposal.configuredDataSources ?? []).find((candidate) => candidate.key === key);
    if (!part) {
      throw new NotFoundException(`This application does not hold the data source ${key}`);
    }
    return part;
  }

  private async removeBlob(blobName?: string): Promise<void> {
    if (!blobName) {
      return;
    }
    await this.storageService.deleteBlob(blobName).catch((error) => {
      // The application no longer points at the file; one left in storage is waste, never a wrong answer.
      this.logger.warn(`Marked template ${blobName} could not be removed: ${String(error)}`);
    });
  }

  /**
   * A file made from an older template version is kept and only marked as out of date. A new template version
   * never invalidates an application's file; the warning is the researcher's to act on.
   *
   * Takes the key and the file, never a copy of the part: the part is a Mongoose subdocument, and a spread copy
   * of one keeps none of its fields, so the key would be lost and the released template not found.
   */
  private async toDto(
    key: string,
    variableFile: ConfiguredVariableFile | undefined,
    known?: OfferedTemplateDto,
  ): Promise<VariableSelectionDto> {
    const template = known ?? (await this.configTemplateService.findReleased(key));
    const file: VariableFileDto | undefined = variableFile
      ? {
          fileName: variableFile.fileName,
          fileSize: variableFile.fileSize,
          mimetype: variableFile.mimetype,
          templateVersion: variableFile.templateVersion,
          uploadedAt: variableFile.uploadedAt,
          markedCount: variableFile.markedCount,
          markedRows: variableFile.markedRows,
          scanned: variableFile.unscanned === false,
        }
      : undefined;
    return {
      key,
      template,
      file,
      outdated: Boolean(file && template && file.templateVersion < template.version),
    };
  }
}
