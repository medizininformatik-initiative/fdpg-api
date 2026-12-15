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
import { ConfiguredDataSourcePart } from 'src/modules/proposal/schema/sub-schema/configured-data-source-part.schema';
import { ProposalStatus } from 'src/modules/proposal/enums/proposal-status.enum';
import { ProposalDocument } from 'src/modules/proposal/schema/proposal.schema';
import { ProposalCrudService } from 'src/modules/proposal/services/proposal-crud.service';
import { StorageService } from 'src/modules/storage/storage.service';
import { OfferedTemplateDto } from '../dto/config-template.dto';
import { assertNotLegacyWorkbook } from '../import/template-format';
import { VariableFileDto, VariableSelectionDto } from '../dto/variable-file.dto';
import { ConfigTemplateService, TemplateDownload } from './config-template.service';

/** Where a researcher's marked template lives. The path names the application, never the data source's key. */
const VARIABLE_FILE_PREFIX = (proposalId: string) => `proposal/${proposalId}/VARIABLE_SELECTION_FILE`;

/** While the application is being written its file can be replaced; a handed-in one keeps the file it was sent
 * with, because removing it deletes the stored file for good. */
const EDITABLE_STATUSES: readonly ProposalStatus[] = [ProposalStatus.Draft, ProposalStatus.Rework];

/**
 * Page 3's Method A part of an application: what the researcher downloads, the marked file they upload again,
 * and the template version the application keeps.
 *
 * The marks themselves are not read. Whether a row was ticked is page 4's question; this service only keeps the
 * file and the version it was made from.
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
    return this.toDto(part);
  }

  /**
   * Stores the marked template on the application and records the template version it was made from. The shared
   * upload check and the malware scan run before anything is kept.
   *
   * The file itself is not read here: whether the right rows are marked is checked elsewhere.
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
    // The marked file is not read, but the format still has to be one the ticket allows, and Windows gives a
    // .csv and a .xls the same type.
    assertNotLegacyWorkbook(file.buffer);
    const template = await this.configTemplateService.findReleased(part.key);
    if (!template) {
      throw new ConflictException(`${part.key} has no released template to mark`);
    }

    const blobName = `${VARIABLE_FILE_PREFIX(proposalId)}/${uuidv4()}`;
    await this.storageService.uploadFile(blobName, file, user, ApplicationUpload.VariableSelectionFile);

    const replaced = part.variableFile?.blobName;
    part.variableFile = {
      fileName: file.originalname,
      fileSize: file.size ?? file.buffer.length,
      mimetype: file.mimetype as SupportedMimetype,
      blobName,
      templateVersion: template.version,
      uploadedAt: new Date(),
    };
    proposal.markModified('configuredDataSources');
    try {
      await proposal.save();
    } catch (error) {
      // The application still points at the file it had, so the new one goes with the failure.
      await this.removeBlob(blobName);
      throw error;
    }
    await this.removeBlob(replaced);

    return this.toDto(part, template);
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
    const removed = part.variableFile?.blobName;
    part.variableFile = undefined;
    proposal.markModified('configuredDataSources');
    await proposal.save();
    await this.removeBlob(removed);
    return this.toDto(part);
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
   */
  private async toDto(part: ConfiguredDataSourcePart, known?: OfferedTemplateDto): Promise<VariableSelectionDto> {
    const template = known ?? (await this.configTemplateService.findReleased(part.key));
    const file: VariableFileDto | undefined = part.variableFile
      ? {
          fileName: part.variableFile.fileName,
          fileSize: part.variableFile.fileSize,
          mimetype: part.variableFile.mimetype,
          templateVersion: part.variableFile.templateVersion,
          uploadedAt: part.variableFile.uploadedAt,
        }
      : undefined;
    return {
      key: part.key,
      template,
      file,
      outdated: Boolean(file && template && file.templateVersion < template.version),
    };
  }
}
