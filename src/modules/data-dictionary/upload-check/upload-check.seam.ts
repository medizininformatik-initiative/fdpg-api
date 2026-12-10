import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * The shared upload check of `INTERFACES.md` section 6 (FDPG-45, FDPG-46, Dimitris): every upload calls it before
 * storing, told which kind of path it is on.
 *
 * SEAM (`PHASE1-RULES.md` decision 16): the shared check is not on `phase1/phase1_a` yet. Until it is, the wave-file
 * upload uses `LocalJsonUploadCheck` below through the token `UPLOAD_CHECK`. When FDPG-45 and FDPG-46 merge, bind
 * `UPLOAD_CHECK` to the shared service in `data-dictionary.module.ts`, adapt the call in `DataDictionaryService` if
 * its signature differs, and delete this file.
 */
export enum UploadPathType {
  /** Template, guide image, logo, dictionary, data-holder list: refuse a type mismatch, an infected file, and everything while the scanner is down. */
  New = 'NEW',
  /** Today's MII and DIfE uploads: light checks (decision 11). */
  Legacy = 'LEGACY',
}

export interface UploadCheck {
  /** Throws when the file must not be stored. */
  check(file: Pick<Express.Multer.File, 'originalname' | 'buffer'>, pathType: UploadPathType): Promise<void>;
}

export const UPLOAD_CHECK = Symbol('UPLOAD_CHECK');

/**
 * The dev-only setting of decision 11: `true` lets a new-path upload through unscanned while no scanner runs. Unset
 * everywhere else, so a new-path upload is refused there, as decision 11 requires while the scanner is down.
 */
export const ALLOW_UNSCANNED_SETTING = 'UPLOAD_ALLOW_UNSCANNED';

/** Magic bytes of binary formats a renamed file may carry. */
const BINARY_SIGNATURES: { name: string; bytes: number[] }[] = [
  { name: 'PDF', bytes: [0x25, 0x50, 0x44, 0x46] },
  { name: 'ZIP or Office', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { name: 'Office 97-2003', bytes: [0xd0, 0xcf, 0x11, 0xe0] },
  { name: 'PNG', bytes: [0x89, 0x50, 0x4e, 0x47] },
  { name: 'JPEG', bytes: [0xff, 0xd8, 0xff] },
  { name: 'GIF', bytes: [0x47, 0x49, 0x46, 0x38] },
  { name: 'GZIP', bytes: [0x1f, 0x8b] },
  { name: 'Windows executable', bytes: [0x4d, 0x5a] },
];

/**
 * The local stand-in for the shared check, for JSON files on a new path only: the name must end in `.json` and the
 * content must be UTF-8 text without a binary signature (JSON has no magic bytes, so it is checked by content,
 * FDPG-45). Whether the text is valid JSON is the dictionary check's first error, so the file is kept with its report.
 * It has no malware scanner, so it treats the scanner as down: it refuses every file (503) unless the dev-only
 * setting `UPLOAD_ALLOW_UNSCANNED=true` is set, and then logs the file as not scanned.
 */
@Injectable()
export class LocalJsonUploadCheck implements UploadCheck {
  private readonly logger = new Logger(LocalJsonUploadCheck.name);

  constructor(private readonly configService: ConfigService) {}

  async check(file: Pick<Express.Multer.File, 'originalname' | 'buffer'>, pathType: UploadPathType): Promise<void> {
    if (pathType !== UploadPathType.New) {
      throw new Error('LocalJsonUploadCheck serves the new upload paths only');
    }
    if (!/\.json$/i.test(file.originalname ?? '')) {
      throw new BadRequestException('A data dictionary must be a .json file');
    }
    const buffer = file.buffer ?? Buffer.alloc(0);
    const signature = BINARY_SIGNATURES.find(({ bytes }) => bytes.every((byte, index) => buffer[index] === byte));
    if (signature) {
      throw new BadRequestException(`The file is a ${signature.name} file, not JSON`);
    }
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      throw new BadRequestException('The file is not UTF-8 text, so it cannot be JSON');
    }
    if (buffer.includes(0)) {
      throw new BadRequestException('The file holds binary data, so it cannot be JSON');
    }
    if (this.configService.get<string>(ALLOW_UNSCANNED_SETTING) !== 'true') {
      throw new ServiceUnavailableException('The malware scanner is not available, so the file cannot be stored');
    }
    this.logger.warn(`Not scanned for malware (the shared upload check is not merged yet): ${file.originalname}`);
  }
}
