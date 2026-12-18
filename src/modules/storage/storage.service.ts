import { Client, ItemBucketMetadata } from 'minio';
import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ALL_UPLOAD_MIMETYPES } from 'src/shared/constants/upload-types';
import { UploadPurpose } from 'src/shared/enums/upload-purpose.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import {
  ContentTypeSource,
  detectContentType,
  getContentTypeSource,
  logContentTypeDetection,
} from 'src/shared/utils/detect-content-type.util';
import { checkUpload } from 'src/shared/utils/check-upload.util';
import { validateMimetype } from 'src/shared/utils/validate-mimetype.util';
import { sanitizeForLog } from 'src/shared/utils/sanitize-for-log.util';
import { AntivirusService, ScanGateResult } from '../antivirus/antivirus.service';
import { PublicStorageService } from './public-storage.service';
import { scanMetadata } from './scan-metadata.util';

const PROMOTED_METADATA: Record<string, string> = {
  'content-disposition': 'Content-Disposition',
  userlocation: 'userLocation',
  userid: 'userId',
};

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly minioClient: Client;
  private readonly bucketName: string;
  private readonly publicBucketName: string;
  private readonly endPoint: string;
  private readonly port: number;
  private readonly useSSL: boolean;

  constructor(
    private readonly configService: ConfigService,
    private readonly antivirusService: AntivirusService,
    @Optional() private readonly publicStorageService?: PublicStorageService,
  ) {
    this.endPoint = this.configService.get('S3_ENDPOINT');
    this.port = parseInt(this.configService.get('S3_PORT') || '443');
    this.useSSL = (this.configService.get('S3_USE_SSL') || '').toLowerCase() === 'true';
    const accessKey = this.configService.get('S3_ACCESSKEY');
    const secretKey = this.configService.get('S3_SECRETKEY');

    this.minioClient = new Client({
      endPoint: this.endPoint,
      port: this.port,
      useSSL: this.useSSL,
      accessKey,
      secretKey,
    });

    this.bucketName = this.configService.get('S3_BUCKET');
    this.publicBucketName = this.configService.get('S3_PUBLIC_BUCKET');
  }

  /**
   * Write a client-supplied or API-generated file to the private bucket, once the upload check
   * and the scan gate have admitted it.
   * @param blobName
   * @param file
   * @param user
   * @param purpose What the file is being uploaded for. Omitted for files the API generates and
   * for the few call sites that have no use case of their own; those are checked against the full
   * list of supported types.
   * @returns What the gate concluded, or undefined for a file the API generated itself and
   * therefore never submitted to it.
   */
  async uploadFile(
    blobName: string,
    file: Express.Multer.File,
    user: IRequestUser,
    purpose?: UploadPurpose,
  ): Promise<ScanGateResult | undefined> {
    const source = getContentTypeSource(file);
    await this.applyUploadCheck(blobName, file, source, purpose);

    // The scan gate. Nothing a client sent is written before it resolves, so no download or
    // presigned URL can be issued for a file that has not passed it. Files the API builds itself
    // are left out: they never came from a client, and the uploads that produce them happen after
    // the response has gone out, where a refusal would have no caller.
    const scan =
      source === ContentTypeSource.Generated
        ? undefined
        : await this.antivirusService.assertFileIsAcceptable(file, { context: blobName, purpose });

    const encodedFileName = encodeURIComponent(file.originalname);
    const filenameRemovedNonAscii = file.originalname.replace(/[^\x00-\x7F]/g, '');
    const userLocationRemovedNonAscii = user.miiLocation ? user.miiLocation.replace(/[^\x00-\x7F]/g, '_') : null;

    const metadata: ItemBucketMetadata = {
      'Content-Type': file.mimetype,
      'Content-Disposition': `attachment; filename="${filenameRemovedNonAscii}"; filename*=UTF-8''${encodedFileName}`,
      userLocation: userLocationRemovedNonAscii,
      userId: user.userId,
      ...scanMetadata(scan),
    };

    try {
      await this.minioClient.putObject(this.bucketName, blobName, file.buffer, file.size, metadata);
    } catch (error) {
      this.logger.error(`Failed to upload Blob ${sanitizeForLog(blobName)}`, error);
      this.logger.error(`Failed blob content type: ${sanitizeForLog(file.mimetype)}`);
      throw new Error();
    }

    return scan;
  }

  /**
   * Files the API generated itself, and bytes copied between buckets, are inspected for the log
   * and never refused, whatever the check mode.
   */
  private async applyUploadCheck(
    blobName: string,
    file: Express.Multer.File,
    source: ContentTypeSource,
    purpose?: UploadPurpose,
  ): Promise<void> {
    if (source !== ContentTypeSource.Upload || purpose === undefined) {
      if (purpose === undefined) {
        validateMimetype(file, ALL_UPLOAD_MIMETYPES);
      }
      await this.inspectContentType(blobName, file, source);
      return;
    }

    await checkUpload(this.logger, file, purpose, blobName);
  }

  /**
   * Logs how the declared mime type compares with the file signature. Observational only:
   * neither a mismatch nor a detector failure blocks the upload.
   */
  private async inspectContentType(
    blobName: string,
    file: Express.Multer.File,
    source: ContentTypeSource,
  ): Promise<void> {
    const detection = await detectContentType(file);
    logContentTypeDetection(this.logger, detection, { blobName, size: file?.size, source });
  }

  async getSasUrl(blobName: string, longLife: boolean = false): Promise<string> {
    const lifetimeInSeconds = longLife ? 60 * 60 * 24 * 7 : 20; // 7 days or 20 seconds

    const exists = await this.blobExists(blobName);
    if (!exists) {
      throw new NotFoundException('Upload does not exist');
    }

    return await this.minioClient.presignedGetObject(this.bucketName, blobName, lifetimeInSeconds);
  }

  async blobExists(blobName: string): Promise<boolean> {
    try {
      await this.minioClient.statObject(this.bucketName, blobName);
      return true;
    } catch {
      return false;
    }
  }

  async getObject(blobName: string) {
    return await this.minioClient.getObject(this.bucketName, blobName);
  }

  async deleteBlob(blobName: string): Promise<void> {
    const exists = await this.blobExists(blobName);
    if (!exists) {
      return;
    }
    await this.minioClient.removeObject(this.bucketName, blobName);
  }

  async deleteManyBlobs(blobNames: string[]): Promise<void> {
    await this.minioClient.removeObjects(this.bucketName, blobNames);
  }

  /**
   * Copy a file from private bucket to public bucket for permanent access
   * If PublicStorageService is available and configured, uploads to IONOS Cloud
   * Otherwise, copies to local MinIO public bucket
   * @param blobName - The name of the file in the private bucket
   * @returns The permanent public URL
   */
  async copyToPublicBucket(blobName: string): Promise<string> {
    return this.copyToPublicBucketWithName(blobName, blobName);
  }

  async copyToPublicBucketWithName(sourceBlobName: string, targetBlobName: string): Promise<string> {
    const exists = await this.blobExists(sourceBlobName);
    if (!exists) {
      throw new NotFoundException('File does not exist in private bucket');
    }

    const { file, metaData } = await this.readPrivateObject(sourceBlobName, targetBlobName);

    // If PublicStorageService is configured and available, upload to IONOS Cloud
    if (this.publicStorageService?.isAvailable()) {
      await this.publicStorageService.uploadFile(targetBlobName, file, undefined, ContentTypeSource.Copy);
      return this.publicStorageService.getPublicUrl(targetBlobName);
    }

    // Fallback: copy to the local MinIO public bucket. Read-then-scan-then-write rather than a
    // server-side copyObject, so promotion is gated identically on both branches.
    const scan = await this.antivirusService.assertFileIsAcceptable(file, { context: targetBlobName });
    await this.inspectContentType(targetBlobName, file, ContentTypeSource.Copy);

    await this.minioClient.putObject(
      this.publicBucketName,
      targetBlobName,
      file.buffer,
      file.size,
      this.promotedMetadata(metaData, file.mimetype, scan),
    );
    return this.getPublicUrl(targetBlobName);
  }

  /**
   * Reads a private object into memory so promotion can be re-scanned. Scan state recorded at
   * upload time is deliberately not trusted: correctness depends on scanning at every write.
   */
  private async readPrivateObject(
    sourceBlobName: string,
    targetBlobName: string,
  ): Promise<{ file: Express.Multer.File; metaData: Record<string, string> }> {
    const stream = await this.getObject(sourceBlobName);
    const chunks: Buffer[] = [];

    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }

    const buffer = Buffer.concat(chunks);
    const stat = await this.minioClient.statObject(this.bucketName, sourceBlobName);
    const metaData = (stat.metaData ?? {}) as Record<string, string>;

    return {
      metaData,
      file: {
        buffer,
        size: buffer.length,
        mimetype: metaData['content-type'] || 'application/octet-stream',
        originalname: targetBlobName,
      } as Express.Multer.File,
    };
  }

  /**
   * A rewrite does not carry the metadata a server-side copy would have carried, so the fields the
   * object is read back with are reapplied. Content-Disposition decides the name a browser saves
   * the file under, and the two owner fields are the object's only record of who uploaded it.
   * Metadata is read back with lower-cased keys, so the names written here are the canonical ones.
   *
   * The scan marker is re-evaluated rather than carried over: promotion scans the bytes again, so
   * the source object's marker says nothing about this write.
   */
  private promotedMetadata(
    metaData: Record<string, string>,
    mimetype: string,
    scan: ScanGateResult | undefined,
  ): ItemBucketMetadata {
    const promoted: ItemBucketMetadata = { 'Content-Type': mimetype, ...scanMetadata(scan) };

    Object.entries(PROMOTED_METADATA).forEach(([sourceKey, targetKey]) => {
      if (metaData[sourceKey] !== undefined) {
        promoted[targetKey] = metaData[sourceKey];
      }
    });

    return promoted;
  }

  /**
   * Get permanent public URL for a file in the public bucket
   * @param blobName - The name of the file
   * @returns The permanent public URL
   */
  getPublicUrl(blobName: string): string {
    const protocol = this.useSSL ? 'https' : 'http';
    const portPart = (this.useSSL && this.port === 443) || (!this.useSSL && this.port === 80) ? '' : `:${this.port}`;
    return `${protocol}://${this.endPoint}${portPart}/${this.publicBucketName}/${blobName}`;
  }

  /**
   * Check if a file exists in the public bucket
   * @param blobName - The name of the file
   * @returns true if file exists, false otherwise
   */
  async publicBlobExists(blobName: string): Promise<boolean> {
    try {
      await this.minioClient.statObject(this.publicBucketName, blobName);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Delete a file from the public bucket
   * @param blobName - The name of the file to delete
   */
  async deletePublicBlob(blobName: string): Promise<void> {
    const exists = await this.publicBlobExists(blobName);
    if (!exists) {
      return;
    }
    await this.minioClient.removeObject(this.publicBucketName, blobName);
  }
}
