import { workbookWith } from 'src/modules/config-template/__tests__/template-fixture';
import { MAX_HOLDER_ROWS, readHolderFile } from '../import/holder-file';

const COLUMNS = ['Name (English)', 'Name (German)', 'Note'];

describe('readHolderFile (FDPG-26 import)', () => {
  it('reads a .xlsx: one data holder per row with a name, rows counted from the header', async () => {
    const file = await workbookWith(COLUMNS, [
      ['University Hospital Leipzig', 'Universitätsklinikum Leipzig', 'DIZ'],
      ['', '', ''],
      ['', 'Robert Koch-Institut', ''],
    ]);

    const content = await readHolderFile(file);

    expect(content.problem).toBeUndefined();
    expect(content.columns).toEqual(COLUMNS);
    expect(content.rows).toEqual([
      { line: 2, en: 'University Hospital Leipzig', de: 'Universitätsklinikum Leipzig', note: 'DIZ' },
      { line: 4, en: undefined, de: 'Robert Koch-Institut', note: undefined },
    ]);
  });

  it('reads columns in any order, ignores further columns, and takes the German headings', async () => {
    const file = await workbookWith(['Simplifier', 'Notiz', 'Name (Deutsch)', 'Name (Englisch)'], [
      ['x', 'n', 'Charité', 'Charité Berlin'],
    ]);
    const content = await readHolderFile(file);
    expect(content.rows).toEqual([{ line: 2, en: 'Charité Berlin', de: 'Charité', note: 'n' }]);
  });

  it('reads a .csv with semicolons, a byte-order mark and a quoted cell', async () => {
    const csv = '﻿Name (English);Name (German);Note\r\n"Jena; University";Universität Jena;\r\n\r\n';
    const content = await readHolderFile(Buffer.from(csv, 'utf8'));
    expect(content.rows).toEqual([{ line: 2, en: 'Jena; University', de: 'Universität Jena', note: undefined }]);
  });

  it('names the columns of a file without a name column', async () => {
    const file = await workbookWith(['Organisation', 'Role'], [['Leipzig', 'Contributor']]);
    const content = await readHolderFile(file);
    expect(content.problem).toBe('NO_NAME_COLUMNS');
    expect(content.columns).toEqual(['Organisation', 'Role']);
  });

  it('refuses a workbook with macros and an old .xls', async () => {
    expect((await readHolderFile(await workbookWith(COLUMNS, [['A', '', '']], { macros: true }))).problem).toBe(
      'UNREADABLE',
    );
    const xls = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);
    expect((await readHolderFile(xls)).problem).toBe('UNREADABLE');
  });

  it(`stops after ${MAX_HOLDER_ROWS} rows and says so`, async () => {
    const lines = Array.from({ length: MAX_HOLDER_ROWS + 5 }, (_, index) => `Holder ${index},,`);
    const content = await readHolderFile(Buffer.from(['Name (English),Name (German),Note', ...lines].join('\n')));
    expect(content.rows).toHaveLength(MAX_HOLDER_ROWS);
    expect(content.truncated).toBe(true);
  });

  it('cuts a name to 300 characters', async () => {
    const content = await readHolderFile(Buffer.from(`Name (English)\n${'x'.repeat(400)}`));
    expect(content.rows[0].en).toHaveLength(300);
  });
});
