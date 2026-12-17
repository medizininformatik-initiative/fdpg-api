import { BadRequestException, Injectable, Logger, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { v4 as uuidv4 } from 'uuid';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { StorageService } from 'src/modules/storage/storage.service';
import { MAX_TEXT_IMAGE_BYTES } from 'src/shared/constants/upload-types';
import { ValidationErrorInfo } from 'src/shared/dto/validation/validation-error-info.dto';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { sanitizeForLog } from 'src/shared/utils/sanitize-for-log.util';
import { detectTextImageType } from './image-signature.util';
import { sanitizeSvg } from './svg-sanitize.util';
import { TextImageUploadedDto } from './text-image.dto';
import { TextImageErrorCode, TextImageKind } from './text-image.enum';
import { TextImage, TextImageDocument } from './text-image.schema';

/** A stored picture, read for serving. */
export interface TextImageFile {
  buffer: Buffer;
  mimetype: SupportedMimetype;
}

/** The file extension of the stored object's name, per detected type. */
const EXTENSION: Record<SupportedMimetype.Png | SupportedMimetype.Jpeg | SupportedMimetype.Svg, string> = {
  [SupportedMimetype.Png]: 'png',
  [SupportedMimetype.Jpeg]: 'jpg',
  [SupportedMimetype.Svg]: 'svg',
};

/** Where the files lie in the private bucket. The path carries the picture's own id, never a name a user gave. */
const BLOB_PREFIX: Record<TextImageKind, string> = {
  [TextImageKind.Guide]: 'guide/images',
  [TextImageKind.VariableGuidance]: 'data-source-configs/guidance-images',
  [TextImageKind.FormNotes]: 'form-definitions/notes-images',
};

const PURPOSE: Record<TextImageKind, ConfigUpload> = {
  [TextImageKind.Guide]: ConfigUpload.GuideImage,
  [TextImageKind.VariableGuidance]: ConfigUpload.GuidanceImage,
  // A data source's notes are part of the guide page: the same upload rules as the shared guide's pictures.
  [TextImageKind.FormNotes]: ConfigUpload.GuideImage,
};

/**
 * The pictures of the guide page (FDPG-6) and of the guidance for researchers (FDPG-28). The routes check who may
 * upload and read; this service checks the file, stores it and finds it again.
 *
 * A picture is accepted only as PNG, JPEG or SVG, read from its content, and only up to 2 MB. An SVG is stored only
 * after everything that could run or load something is removed from it (`sanitizeSvg`), because uploads are not
 * scanned while the antivirus is off (user decision, 17 December 2026). The upload then goes through the shared
 * check and the scan gate of the storage service like every other upload; while scanning is off the file is stored
 * and recorded as not scanned (PHASE1-RULES decision 11).
 */
@Injectable()
export class TextImageService {
  private readonly logger = new Logger(TextImageService.name);

  constructor(
    @InjectModel(TextImage.name) private readonly imageModel: Model<TextImageDocument>,
    private readonly storageService: StorageService,
  ) {}

  async store(
    kind: TextImageKind,
    file: Express.Multer.File | undefined,
    user: IRequestUser,
    dataSourceKey?: string,
  ): Promise<TextImageUploadedDto> {
    if (!file?.buffer?.length) {
      throw new BadRequestException({ code: TextImageErrorCode.NoFile, message: 'No file uploaded' });
    }
    // Multer refuses a larger file first; this guards the service when it is called another way.
    if (file.buffer.length > MAX_TEXT_IMAGE_BYTES) {
      throw new PayloadTooLargeException(`A picture may be at most ${MAX_TEXT_IMAGE_BYTES} bytes`);
    }
    const mimetype = detectTextImageType(file.buffer);
    // An SVG is stored only in its cleaned form. Should cleaning fail, the file is refused like any unknown type.
    const buffer = mimetype === SupportedMimetype.Svg ? sanitizeSvg(file.buffer) : file.buffer;
    if (!mimetype || !buffer) {
      this.logger.warn({ event: 'text-image-refused', kind, declared: sanitizeForLog(file.mimetype) });
      throw new ValidationException([
        new ValidationErrorInfo({
          constraint: 'textImageType',
          message: 'Only PNG, JPEG and SVG pictures are accepted.',
          property: 'file',
          code: BadRequestError.UploadMimetypeNotSupported,
        }),
      ]);
    }
    if (buffer !== file.buffer && buffer.length !== file.buffer.length) {
      this.logger.log({ event: 'text-image-svg-cleaned', kind, removedBytes: file.buffer.length - buffer.length });
    }

    const imageId = uuidv4();
    const blobName = `${BLOB_PREFIX[kind]}/${imageId}`;
    // The type read from the bytes replaces the declared one, so the shared check compares the content with the
    // real type and the stored object carries it.
    const checked = {
      ...file,
      buffer,
      size: buffer.length,
      mimetype,
      originalname: `${imageId}.${EXTENSION[mimetype]}`,
    };
    const scan = await this.storageService.uploadFile(blobName, checked, user, PURPOSE[kind]);

    await this.imageModel.create({
      imageId,
      kind,
      ...(dataSourceKey ? { dataSourceKey } : {}),
      blobName,
      mimetype,
      size: buffer.length,
      uploadedBy: user.userId,
      scanned: scan?.scanned ?? false,
    });
    return { imageId, mimetype, size: buffer.length };
  }

  /** The ids among `imageIds` that are pictures of this kind (and of this data source, for the guidance). */
  async findKnownIds(kind: TextImageKind, imageIds: string[], dataSourceKey?: string): Promise<Set<string>> {
    if (!imageIds.length) {
      return new Set();
    }
    const found = await this.imageModel
      .find({ imageId: { $in: imageIds }, kind, ...(dataSourceKey ? { dataSourceKey } : {}) }, { imageId: 1 })
      .lean<Pick<TextImage, 'imageId'>[]>()
      .exec();
    return new Set(found.map((image) => image.imageId));
  }

  /** Refuses with 400 an image id that is not a picture of this kind and data source. */
  async assertKnown(kind: TextImageKind, imageIds: string[], dataSourceKey?: string): Promise<void> {
    const known = await this.findKnownIds(kind, imageIds, dataSourceKey);
    const unknown = imageIds.filter((imageId) => !known.has(imageId));
    if (unknown.length) {
      throw new BadRequestException(`Unknown picture: ${unknown.map((id) => sanitizeForLog(id)).join(', ')}`);
    }
  }

  /** Reads a picture of this kind (and data source); 404 for any other id. */
  async read(kind: TextImageKind, imageId: string, dataSourceKey?: string): Promise<TextImageFile> {
    const image = await this.imageModel
      .findOne({ imageId: String(imageId), kind, ...(dataSourceKey ? { dataSourceKey } : {}) })
      .lean<TextImage>()
      .exec();
    if (!image) {
      throw new NotFoundException('No such picture');
    }
    const stream = await this.storageService.getObject(image.blobName);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    return { buffer: Buffer.concat(chunks), mimetype: image.mimetype };
  }
}
