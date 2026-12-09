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
import { PublicStorageService } from './public-storage.service';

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
   * @param purpose What the file is being uploaded for. Omitted for files the API generates and
   * for the few call sites that have no use case of their own; those are checked against the full
   * list of supported types.
   */
  async uploadFile(
    blobName: string,
    file: Express.Multer.File,
    user: IRequestUser,
    purpose?: UploadPurpose,
  ): Promise<void> {
    await this.applyUploadCheck(blobName, file, getContentTypeSource(file), purpose);

    const encodedFileName = encodeURIComponent(file.originalname);
    const filenameRemovedNonAscii = file.originalname.replace(/[^\x00-\x7F]/g, '');
    const userLocationRemovedNonAscii = user.miiLocation ? user.miiLocation.replace(/[^\x00-\x7F]/g, '_') : null;

    const metadata: ItemBucketMetadata = {
      'Content-Type': file.mimetype,
      'Content-Disposition': `attachment; filename="${filenameRemovedNonAscii}"; filename*=UTF-8''${encodedFileName}`,
      userLocation: userLocationRemovedNonAscii,
      userId: user.userId,
    };

    try {
      await this.minioClient.putObject(this.bucketName, blobName, file.buffer, file.size, metadata);
    } catch (error) {
      this.logger.error('Failed to upload Blob', error);
      this.logger.error('Failed blob options', metadata);
      throw new Error();
    }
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

    // If PublicStorageService is configured and available, upload to IONOS Cloud
    if (this.publicStorageService?.isAvailable()) {
      const stream = await this.getObject(sourceBlobName);
      const chunks: Buffer[] = [];

      for await (const chunk of stream) {
        chunks.push(Buffer.from(chunk));
      }

      const buffer = Buffer.concat(chunks);
      const metadata = await this.minioClient.statObject(this.bucketName, sourceBlobName);

      // Create a mock file object for PublicStorageService
      const file = {
        buffer,
        size: buffer.length,
        mimetype: metadata.metaData['content-type'] || 'application/octet-stream',
        originalname: targetBlobName,
      } as Express.Multer.File;

      // Already inspected on the way into the private bucket; tagged to avoid logging twice.
      await this.publicStorageService.uploadFile(targetBlobName, file, ContentTypeSource.Copy);
      return this.publicStorageService.getPublicUrl(targetBlobName);
    }

    // Fallback: Copy to local MinIO public bucket
    await this.minioClient.copyObject(
      this.publicBucketName,
      targetBlobName,
      `/${this.bucketName}/${sourceBlobName}`,
      null,
    );
    return this.getPublicUrl(targetBlobName);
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
