import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ALLOW_UNSCANNED_SETTING, LocalJsonUploadCheck, UploadPathType } from '../upload-check/upload-check.seam';

const withSetting = (value?: string) =>
  ({ get: (name: string) => (name === ALLOW_UNSCANNED_SETTING ? value : undefined) }) as unknown as ConfigService;

describe('LocalJsonUploadCheck', () => {
  const check = new LocalJsonUploadCheck(withSetting('true'));
  const file = (originalname: string, buffer: Buffer) => ({ originalname, buffer });

  it('lets a .json text file through, valid JSON or not (the dictionary check reports that)', async () => {
    await expect(check.check(file('panel.JSON', Buffer.from('{"a": 1}')), UploadPathType.New)).resolves.toBeUndefined();
    await expect(
      check.check(file('panel.json', Buffer.from('not json äöü')), UploadPathType.New),
    ).resolves.toBeUndefined();
  });

  it('refuses a file that passes the type checks while no scanner runs, unless the dev-only setting is true', async () => {
    for (const value of [undefined, '', 'false', 'TRUE', '1']) {
      await expect(
        new LocalJsonUploadCheck(withSetting(value)).check(file('panel.json', Buffer.from('{}')), UploadPathType.New),
      ).rejects.toThrow(ServiceUnavailableException);
    }
  });

  it('checks the type before the scanner, so a wrong file gets 400 also without the setting', async () => {
    await expect(
      new LocalJsonUploadCheck(withSetting(undefined)).check(file('panel.xlsx', Buffer.from('{}')), UploadPathType.New),
    ).rejects.toThrow(BadRequestException);
  });

  it('refuses another file name', async () => {
    await expect(check.check(file('panel.xlsx', Buffer.from('{}')), UploadPathType.New)).rejects.toThrow(
      BadRequestException,
    );
  });

  it.each([
    ['PDF', Buffer.from('%PDF-1.7')],
    ['ZIP or Office', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00])],
    ['PNG', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d])],
  ])('refuses a renamed %s file', async (name, buffer) => {
    await expect(check.check(file('panel.json', buffer), UploadPathType.New)).rejects.toThrow(name);
  });

  it('refuses content that is not UTF-8 text, or holds binary data', async () => {
    await expect(
      check.check(file('panel.json', Buffer.from([0x7b, 0xff, 0xfe, 0x7d])), UploadPathType.New),
    ).rejects.toThrow('not UTF-8');
    await expect(check.check(file('panel.json', Buffer.from([0x7b, 0x00, 0x7d])), UploadPathType.New)).rejects.toThrow(
      'binary',
    );
  });

  it('serves the new upload paths only', async () => {
    await expect(check.check(file('panel.json', Buffer.from('{}')), UploadPathType.Legacy)).rejects.toThrow(
      'new upload paths only',
    );
  });
});
