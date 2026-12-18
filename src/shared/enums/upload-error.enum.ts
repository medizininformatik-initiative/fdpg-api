/**
 * Codes carried in the errors[] envelope for upload failures. Additive: the upload routes have
 * only ever returned 400-xxx codes, so no existing consumer is affected.
 */
export enum UploadError {
  VirusDetected = '422-001',
  VirusScannerUnavailable = '503-001',
  FileTooLarge = '413-001',
  InternalUploadError = '500-001',
}
