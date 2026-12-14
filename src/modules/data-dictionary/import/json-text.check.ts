import { BadRequestException } from '@nestjs/common';

/** Magic bytes of binary formats a renamed file may carry. JSON itself has no signature. */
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
 * Refuses a wave file that cannot be a JSON text file at all: a name that is not `.json`, a
 * renamed binary file, content that is not UTF-8, or content holding a NUL byte.
 *
 * Whether the text parses as JSON is deliberately not checked here. That is the dictionary
 * check's first error, so a readable text file is kept with its report rather than refused.
 *
 * These refusals are the data dictionary's own. The shared upload check compares the declared
 * type with the content, but it refuses only where a deployment has turned enforcement on, and it
 * reads the file name as information rather than as evidence of the type.
 */
export const assertJsonTextFile = (originalname: string | undefined, content: Buffer): void => {
  if (!/\.json$/i.test(originalname ?? '')) {
    throw new BadRequestException('A data dictionary must be a .json file');
  }

  const signature = BINARY_SIGNATURES.find(({ bytes }) => bytes.every((byte, index) => content[index] === byte));
  if (signature) {
    throw new BadRequestException(`The file is a ${signature.name} file, not JSON`);
  }

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    throw new BadRequestException('The file is not UTF-8 text, so it cannot be JSON');
  }

  if (content.includes(0)) {
    throw new BadRequestException('The file holds binary data, so it cannot be JSON');
  }
};
