import { BadRequestException } from '@nestjs/common';
import { assertJsonTextFile } from '../import/json-text.check';

describe('assertJsonTextFile', () => {
  it('lets a .json text file through, valid JSON or not (the dictionary check reports that)', () => {
    expect(() => assertJsonTextFile('panel.JSON', Buffer.from('{"a": 1}'))).not.toThrow();
    expect(() => assertJsonTextFile('panel.json', Buffer.from('not json äöü'))).not.toThrow();
  });

  it('refuses another file name, and a missing one', () => {
    expect(() => assertJsonTextFile('panel.xlsx', Buffer.from('{}'))).toThrow(BadRequestException);
    expect(() => assertJsonTextFile(undefined, Buffer.from('{}'))).toThrow('must be a .json file');
  });

  it.each([
    ['PDF', Buffer.from('%PDF-1.7')],
    ['ZIP or Office', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00])],
    ['PNG', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d])],
  ])('refuses a renamed %s file', (name, buffer) => {
    expect(() => assertJsonTextFile('panel.json', buffer)).toThrow(name);
  });

  it('refuses content that is not UTF-8 text, or holds binary data', () => {
    expect(() => assertJsonTextFile('panel.json', Buffer.from([0x7b, 0xff, 0xfe, 0x7d]))).toThrow('not UTF-8');
    expect(() => assertJsonTextFile('panel.json', Buffer.from([0x7b, 0x00, 0x7d]))).toThrow('binary');
  });
});
