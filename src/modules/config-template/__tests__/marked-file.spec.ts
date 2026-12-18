import * as JSZip from 'jszip';
import { MAX_MARKED_CHARS, MAX_MARKED_ROWS_KEPT, readMarkedFile } from '../import/marked-file';
import { FDPG_TEMPLATE_COLUMNS } from '../import/template-format';
import { csvWith, odsWith, workbookWith } from './template-fixture';

const COLUMNS = [...FDPG_TEMPLATE_COLUMNS];
const ROWS = [
  ['Age', 'Years at the time of the visit', 'x'],
  ['Sex', 'Administrative sex', ''],
  ['Diagnosis', 'ICD-10 code', 'X'],
];

/** Rewrites every recorded uncompressed size in the archive to a small number, as a crafted file would. */
const understate = (archive: Buffer): void => {
  for (let index = 0; index + 4 <= archive.length; index += 1) {
    const signature = archive.readUInt32LE(index);
    if (signature === 0x04034b50) {
      archive.writeUInt32LE(100, index + 22);
    }
    if (signature === 0x02014b50) {
      archive.writeUInt32LE(100, index + 24);
    }
  }
};

describe('readMarkedFile', () => {
  describe('a delimited text file', () => {
    it('counts the marked rows and keeps what they say', async () => {
      const content = await readMarkedFile(csvWith(COLUMNS, ROWS));

      expect(content.columns).toEqual(COLUMNS);
      expect(content.markedCount).toBe(2);
      expect(content.markedRows).toEqual([
        { item: 'Age', description: 'Years at the time of the visit' },
        { item: 'Diagnosis', description: 'ICD-10 code' },
      ]);
      expect([content.truncated, content.macros]).toEqual([false, false]);
    });

    it('finds the marked column whatever its case and spacing are', async () => {
      const content = await readMarkedFile(csvWith(['item', ' DESCRIPTION ', 'Needed  (X)'], [['Age', 'Years', 'x']]));
      expect(content.markedCount).toBe(1);
    });

    it('takes anything in the marked cell as a mark, not only an x', async () => {
      const marks = [
        ['Age', 'Years', 'ja'],
        ['Sex', 'Sex', '1'],
        ['Weight', 'kg', ' ✓ '],
      ];
      await expect(readMarkedFile(csvWith(COLUMNS, marks))).resolves.toMatchObject({ markedCount: 3 });
    });

    it('counts nothing when no row is marked', async () => {
      const content = await readMarkedFile(csvWith(COLUMNS, [['Age', 'Years', '  ']]));
      expect([content.markedCount, content.markedRows]).toEqual([0, []]);
    });

    it('reads the delimiter the header row uses', async () => {
      const content = await readMarkedFile(csvWith(COLUMNS, ROWS, ';'));
      expect([content.columns, content.markedCount]).toEqual([COLUMNS, 2]);
    });

    it('has no columns and no marks in an empty file', async () => {
      await expect(readMarkedFile(Buffer.from('\n\n'))).resolves.toMatchObject({ columns: [], markedCount: 0 });
    });

    // Excel writes a cell with a line break in it as a quoted field over several lines. Read line by line,
    // the row is split in two and its mark lands on the half that has no item.
    it('joins the lines a quoted cell holds open into one row', async () => {
      const csv = Buffer.from(
        'Item,Description,Needed (x)\n"Age","Years at the visit,\nmeasured",x\nSex,Administrative sex,x\n',
      );

      const content = await readMarkedFile(csv);

      expect(content.markedCount).toBe(2);
      expect(content.markedRows[0]).toEqual({ item: 'Age', description: 'Years at the visit, measured' });
    });

    it('joins a header row written the same way', async () => {
      const csv = Buffer.from('Item,"Description\nof the item",Needed (x)\nAge,Years,x\n');
      const content = await readMarkedFile(csv);
      expect([content.columns, content.markedCount]).toEqual([['Item', 'Description of the item', 'Needed (x)'], 1]);
    });

    it('stops joining instead of swallowing a file behind one stray quote', async () => {
      const lines = Array.from({ length: 300 }, (_unused, index) => `Item ${index},Description,x`).join('\n');
      const csv = Buffer.from(`Item,Description,Needed (x)\n"Age,Years,x\n${lines}\n`);

      const content = await readMarkedFile(csv);

      expect(content.columns).toEqual(COLUMNS);
      expect(content.markedCount).toBeGreaterThan(0);
    });

    // The three columns have to be found wherever they are; only what is kept and compared is capped.
    it('finds the marked column past the width that is kept', async () => {
      const columns = [...Array.from({ length: 54 }, (_unused, index) => `Note ${index}`), 'Needed (x)'];
      const row = [...Array.from({ length: 54 }, (_unused, index) => `value ${index}`), 'x'];

      const content = await readMarkedFile(csvWith(columns, [row]));

      expect(content.markedCount).toBe(1);
      expect(content.columns).toHaveLength(50);
    });

    it('keeps the marked rows within a budget of characters, not of rows alone', async () => {
      const long = 'd'.repeat(1_000);
      const rows = Array.from({ length: MAX_MARKED_ROWS_KEPT }, (_unused, index) => [`Item ${index}`, long, 'x']);

      const content = await readMarkedFile(csvWith(COLUMNS, rows));

      expect(content.markedCount).toBe(MAX_MARKED_ROWS_KEPT);
      expect(content.markedRows.length).toBeLessThan(MAX_MARKED_ROWS_KEPT);
      const kept = content.markedRows.reduce((total, row) => total + row.item.length + row.description.length, 0);
      expect(kept).toBeLessThanOrEqual(MAX_MARKED_CHARS + 500);
    });

    it("keeps the data source's own layout, with nothing marked in it", async () => {
      const content = await readMarkedFile(csvWith(['Variable', 'Comment'], [['age', 'years']]));
      expect([content.columns, content.markedCount]).toEqual([['Variable', 'Comment'], 0]);
    });
  });

  describe('a workbook', () => {
    it('reads the rows through the shared strings table', async () => {
      const content = await readMarkedFile(await workbookWith(COLUMNS, ROWS));
      expect([content.columns, content.markedCount]).toEqual([COLUMNS, 2]);
      expect(content.markedRows[1]).toEqual({ item: 'Diagnosis', description: 'ICD-10 code' });
    });

    it('reads inline strings as well', async () => {
      const content = await readMarkedFile(await workbookWith(COLUMNS, ROWS, { inline: true }));
      expect(content.markedCount).toBe(2);
    });

    // Excel writes no cell for an empty one, so a row's cells say nothing about which column they sit in.
    it('places a cell by its address when the row has gaps', async () => {
      const rows = [
        ['Age', '', 'x'],
        ['Sex', 'Administrative sex', ''],
      ];
      const content = await readMarkedFile(await workbookWith(COLUMNS, rows, { sparse: true }));
      expect(content.markedCount).toBe(1);
      expect(content.markedRows).toEqual([{ item: 'Age', description: '' }]);
    });

    it('says a workbook carries macros instead of reading it', async () => {
      const content = await readMarkedFile(await workbookWith(COLUMNS, ROWS, { macros: true }));
      expect([content.macros, content.markedCount, content.columns]).toEqual([true, 0, []]);
    });

    it('reads nothing out of an archive that holds no sheet', async () => {
      const zip = new JSZip();
      zip.file('[Content_Types].xml', '<Types/>');
      const buffer = await zip.generateAsync({ type: 'nodebuffer' });
      await expect(readMarkedFile(buffer)).resolves.toMatchObject({ columns: [], markedCount: 0, macros: false });
    });

    it('keeps only the first columns of a very wide sheet', async () => {
      const wide = [...COLUMNS, ...Array.from({ length: 80 }, (_unused, index) => `Note ${index}`)];
      const content = await readMarkedFile(await workbookWith(wide, [['Age', 'Years', 'x']]));
      expect(content.columns).toHaveLength(50);
      expect(content.markedCount).toBe(1);
    });

    it('finds the marked column of a workbook past the width that is kept', async () => {
      const columns = [...Array.from({ length: 54 }, (_unused, index) => `Note ${index}`), 'Needed (x)'];
      const row = [...Array.from({ length: 54 }, (_unused, index) => `value ${index}`), 'x'];

      const content = await readMarkedFile(await workbookWith(columns, [row]));

      expect(content.markedCount).toBe(1);
    });

    it('stops at the row cap on a sheet longer than any real template', async () => {
      const many = Array.from({ length: 50_001 }, (_unused, index) => [`Item ${index}`, 'd', 'x']);
      const content = await readMarkedFile(await workbookWith(COLUMNS, many));
      expect(content.truncated).toBe(true);
      expect(content.markedCount).toBe(50_000);
      expect(content.markedRows).toHaveLength(MAX_MARKED_ROWS_KEPT);
    }, 60_000);

    // The size an archive records for a part is written by whoever built it, so the reader counts the bytes
    // it takes instead of believing it.
    it('stops at its own limit on a part whose recorded size understates it', async () => {
      const oversized = async () => {
        const zip = new JSZip();
        zip.file('[Content_Types].xml', '<Types/>');
        zip.file('xl/workbook.xml', '<workbook/>');
        const header = COLUMNS.map(
          (column, index) => `<c r="${String.fromCharCode(65 + index)}1" t="inlineStr"><is><t>${column}</t></is></c>`,
        ).join('');
        zip.file(
          'xl/worksheets/sheet1.xml',
          `<worksheet><sheetData><row r="1">${header}</row>${'<!-- '.padEnd(12_000_000, 'x')} --></sheetData></worksheet>`,
        );
        return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      };
      const crafted = await oversized();
      understate(crafted);
      expect(crafted.length).toBeLessThan(200_000);

      await expect(readMarkedFile(crafted)).resolves.toMatchObject({
        columns: COLUMNS,
        markedCount: 0,
        truncated: true,
      });
    }, 30_000);
  });

  describe('an OpenDocument spreadsheet', () => {
    it('counts the marked rows of the first sheet', async () => {
      const buffer = await odsWith(
        COLUMNS,
        ROWS.map((cells) => ({ cells })),
      );
      const content = await readMarkedFile(buffer);
      expect([content.columns, content.markedCount]).toEqual([COLUMNS, 2]);
      expect(content.markedRows[0]).toEqual({ item: 'Age', description: 'Years at the time of the visit' });
    });

    // A run of equal cells is written once. Read without that count, every column after it is in the wrong place.
    it('honours a cell that stands for several columns', async () => {
      const buffer = await odsWith(
        ['Item', 'Spare', 'Spare', 'Description', 'Needed (x)'],
        [{ cells: ['Age', { repeat: 2 }, 'Years', 'x'] }],
      );
      const content = await readMarkedFile(buffer);
      expect(content.markedCount).toBe(1);
      expect(content.markedRows).toEqual([{ item: 'Age', description: 'Years' }]);
    });

    it('counts a row that stands for several rows as many times', async () => {
      const buffer = await odsWith(COLUMNS, [{ cells: ['Age', 'Years', 'x'], repeat: 3 }]);
      await expect(readMarkedFile(buffer)).resolves.toMatchObject({ markedCount: 3 });
    });

    it('skips the empty rows a sheet ends with, however many it claims', async () => {
      const buffer = await odsWith(COLUMNS, [
        { cells: ['Age', 'Years', 'x'] },
        { cells: [{ repeat: 16_384 }], repeat: 1_048_576 },
      ]);
      const content = await readMarkedFile(buffer);
      expect([content.markedCount, content.truncated]).toEqual([1, false]);
    });

    it('keeps the columns in place across a cell covered by a merged one', async () => {
      const buffer = await odsWith(COLUMNS, [{ cells: ['Age', { covered: true }, 'x'] }]);
      await expect(readMarkedFile(buffer)).resolves.toMatchObject({ markedCount: 1 });
    });

    it('finds the marked column of an OpenDocument sheet past the width that is kept', async () => {
      const columns = [...Array.from({ length: 54 }, (_unused, index) => `Note ${index}`), 'Needed (x)'];
      const cells = [...Array.from({ length: 54 }, (_unused, index) => `value ${index}`), 'x'];

      const content = await readMarkedFile(await odsWith(columns, [{ cells }]));

      expect(content.markedCount).toBe(1);
    });

    it('counts nothing when no row of an OpenDocument sheet is marked', async () => {
      const buffer = await odsWith(COLUMNS, [{ cells: ['Age', 'Years'] }]);
      await expect(readMarkedFile(buffer)).resolves.toMatchObject({ markedCount: 0 });
    });
  });
});
