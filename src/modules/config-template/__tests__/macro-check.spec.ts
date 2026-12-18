import * as JSZip from 'jszip';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { BadRequestError } from 'src/shared/enums/bad-request-error.enum';
import { readMarkedFile } from '../import/marked-file';
import { hasMacros, openArchive } from '../import/spreadsheet-source';
import { assertNotMacroWorkbookType, FDPG_TEMPLATE_COLUMNS, readTemplateFormat } from '../import/template-format';
import { templateMulterOptions } from '../template-http.util';
import { odsWith, workbookWith } from './template-fixture';

/**
 * The macro check on both upload routes: Excel's VBA project, LibreOffice's Basic and script macros, and an Excel
 * macro format refused by its name or declared type before the upload check calls it an unknown type.
 */

const COLUMNS = [...FDPG_TEMPLATE_COLUMNS];

const MANIFEST_HEAD =
  '<?xml version="1.0" encoding="UTF-8"?>' +
  '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3">' +
  '<manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/>' +
  '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>';

/** A clean OpenDocument spreadsheet, with extra parts added to its archive and entries to its manifest. */
const odsAdding = async (parts: Record<string, string>, manifestEntries: string[] = []): Promise<Buffer> => {
  const zip = await JSZip.loadAsync(await odsWith(COLUMNS, [{ cells: ['Age', 'Years', 'x'] }]));
  zip.file('META-INF/manifest.xml', `${MANIFEST_HEAD}${manifestEntries.join('')}</manifest:manifest>`);
  Object.entries(parts).forEach(([path, text]) => zip.file(path, text));
  return zip.generateAsync({ type: 'nodebuffer' });
};

/** The parts LibreOffice writes for a Basic macro in the document's "Standard" library. */
const BASIC_MACRO = {
  'Basic/script-lc.xml': '<library:libraries/>',
  'Basic/Standard/script-lb.xml': '<library:library library:name="Standard"/>',
  'Basic/Standard/Module1.xml': '<script:module script:name="Module1">Sub Main\nEnd Sub</script:module>',
};

const entry = (path: string, mediaType: string) =>
  `<manifest:file-entry manifest:full-path="${path}" manifest:media-type="${mediaType}"/>`;

const macrosIn = async (buffer: Buffer): Promise<boolean> => hasMacros((await openArchive(buffer))!);

const codeOf = (action: () => unknown): string | undefined => {
  try {
    action();
    return undefined;
  } catch (error) {
    return (error as ValidationException).validationErrors?.[0]?.code;
  }
};

describe('the macro check', () => {
  describe('hasMacros', () => {
    it('finds none in a clean OpenDocument spreadsheet', async () => {
      expect(await macrosIn(await odsAdding({}))).toBe(false);
    });

    it('finds a Basic macro in an OpenDocument spreadsheet', async () => {
      const ods = await odsAdding(BASIC_MACRO, [
        entry('Basic/Standard/Module1.xml', 'text/xml'),
        entry('Basic/script-lc.xml', 'text/xml'),
      ]);
      expect(await macrosIn(ods)).toBe(true);
    });

    it('finds a Basic folder even when the manifest leaves it out', async () => {
      expect(await macrosIn(await odsAdding(BASIC_MACRO))).toBe(true);
    });

    it('finds a Python macro under Scripts', async () => {
      expect(await macrosIn(await odsAdding({ 'Scripts/python/macro.py': 'def run():\n    pass\n' }))).toBe(true);
    });

    it('finds a manifest entry that names a macro folder although the part is missing', async () => {
      expect(await macrosIn(await odsAdding({}, [entry('Scripts/python/macro.py', '')]))).toBe(true);
    });

    it('finds a manifest entry of a script media type', async () => {
      expect(
        await macrosIn(await odsAdding({ 'Other/run.js': 'x' }, [entry('Other/run.js', 'application/javascript')])),
      ).toBe(true);
    });

    it('finds the VBA project of an Excel workbook', async () => {
      expect(await macrosIn(await workbookWith(COLUMNS, [['Age', 'Years', 'x']], { macros: true }))).toBe(true);
    });

    it('finds an Excel 4.0 macro sheet', async () => {
      const zip = await JSZip.loadAsync(await workbookWith(COLUMNS, [['Age', 'Years', 'x']]));
      zip.file('xl/macrosheets/sheet1.xml', '<xm:macrosheet/>');
      expect(await macrosIn(await zip.generateAsync({ type: 'nodebuffer' }))).toBe(true);
    });

    it('finds none in a clean Excel workbook', async () => {
      expect(await macrosIn(await workbookWith(COLUMNS, [['Age', 'Years', 'x']]))).toBe(false);
    });
  });

  describe('the readers', () => {
    it("say a researcher's OpenDocument file with a Basic macro carries macros", async () => {
      const content = await readMarkedFile(await odsAdding(BASIC_MACRO));
      expect([content.macros, content.markedCount]).toEqual([true, 0]);
    });

    it("count the marks of a researcher's clean OpenDocument file", async () => {
      const content = await readMarkedFile(await odsAdding({}));
      expect([content.macros, content.markedCount]).toEqual([false, 1]);
    });

    it('refuse a template workbook that carries macros', async () => {
      const workbook = await workbookWith(COLUMNS, [], { macros: true });
      const code = await readTemplateFormat(workbook, SupportedMimetype.MsExcelX).then(
        () => undefined,
        (error: ValidationException) => error.validationErrors?.[0]?.code,
      );
      expect(code).toBe(BadRequestError.VariableFileHasMacros);
    });
  });

  describe('assertNotMacroWorkbookType', () => {
    it.each([
      ['an .xlsm name', { originalname: 'variables.xlsm', mimetype: 'application/octet-stream' }],
      ['an .XLTM name', { originalname: 'VARIABLES.XLTM', mimetype: '' }],
      ['an .xlam name', { originalname: 'tools.xlam' }],
      [
        'the declared macro workbook type',
        { originalname: 'variables', mimetype: 'application/vnd.ms-excel.sheet.macroEnabled.12' },
      ],
    ])('refuses %s with the macro refusal', (_label, file) => {
      expect(codeOf(() => assertNotMacroWorkbookType(file))).toBe(BadRequestError.VariableFileHasMacros);
    });

    it.each([
      ['an .xlsx', { originalname: 'variables.xlsx', mimetype: SupportedMimetype.MsExcelX }],
      ['an .ods', { originalname: 'variables.ods', mimetype: SupportedMimetype.OpendocumentSpreadsheet }],
      ['a .csv', { originalname: 'variables.csv', mimetype: SupportedMimetype.Csv }],
      ['a name that only contains .xlsm', { originalname: 'old.xlsm.xlsx', mimetype: SupportedMimetype.MsExcelX }],
    ])('lets %s through', (_label, file) => {
      expect(codeOf(() => assertNotMacroWorkbookType(file))).toBeUndefined();
    });
  });

  describe('the upload filter of the template routes', () => {
    type FileFilter = (
      request: object,
      file: Express.Multer.File,
      callback: (error: Error | null, accepted: boolean) => void,
    ) => void;

    const run = (file: Partial<Express.Multer.File>) => {
      let outcome: { error: Error | null; accepted: boolean } = { error: null, accepted: false };
      (templateMulterOptions().fileFilter as unknown as FileFilter)({}, file as Express.Multer.File, (error, ok) => {
        outcome = { error, accepted: ok };
      });
      return outcome;
    };

    it('refuses an .xlsm with the macro refusal, before the upload check sees its type', () => {
      const outcome = run({
        originalname: 'variables.xlsm',
        mimetype: 'application/vnd.ms-excel.sheet.macroEnabled.12',
      });
      expect(outcome.accepted).toBe(false);
      expect((outcome.error as ValidationException).validationErrors[0].code).toBe(
        BadRequestError.VariableFileHasMacros,
      );
    });

    it('passes an .xlsx on to the upload check', () => {
      expect(run({ originalname: 'variables.xlsx', mimetype: SupportedMimetype.MsExcelX })).toEqual({
        error: null,
        accepted: true,
      });
    });
  });
});
