import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { DirectUpload, UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { ApplicationUpload, ConfigUpload, UploadPurpose } from '../../enums/upload-purpose.enum';
import {
  ALL_UPLOAD_MIMETYPES,
  IMAGE_UPLOAD_MIMETYPES,
  MARKED_TEMPLATE_UPLOAD_MIMETYPES,
  PDF_UPLOAD_MIMETYPES,
  TEMPLATE_UPLOAD_MIMETYPES,
  TEXT_IMAGE_UPLOAD_MIMETYPES,
  UPLOAD_ALLOWED_MIMETYPES,
} from '../upload-types';

const allPurposes: UploadPurpose[] = [
  ...Object.values(DirectUpload),
  ...Object.values(UseCaseUpload),
  ...Object.values(ConfigUpload),
  ...Object.values(ApplicationUpload),
];

describe('upload types', () => {
  describe('the full list', () => {
    it('holds the thirty-four types the upload routes accept', () => {
      expect(ALL_UPLOAD_MIMETYPES).toHaveLength(34);
    });

    it('does not grow when a type is added to the supported mime types', () => {
      // The list used to be Object.values(SupportedMimetype), which made every addition to that
      // enum widen every upload route.
      expect(Object.values(SupportedMimetype).length).toBeGreaterThan(ALL_UPLOAD_MIMETYPES.length);
      expect(ALL_UPLOAD_MIMETYPES).not.toContain(SupportedMimetype.Csv);
    });
  });

  it('maps every upload purpose to a list', () => {
    for (const purpose of allPurposes) {
      expect(UPLOAD_ALLOWED_MIMETYPES[purpose]).toBeDefined();
    }
    expect(Object.keys(UPLOAD_ALLOWED_MIMETYPES)).toHaveLength(allPurposes.length);
  });

  it('keeps the report uploads on images, SVG included', () => {
    expect(UPLOAD_ALLOWED_MIMETYPES[UseCaseUpload.ReportUpload]).toBe(IMAGE_UPLOAD_MIMETYPES);
    expect(IMAGE_UPLOAD_MIMETYPES).toContain(SupportedMimetype.Svg);
  });

  // FDPG-6 and FDPG-28: SVG is accepted and cleaned before it is stored (user decision, 17 December 2026).
  it('takes PNG, JPEG and SVG for the pictures of the guide and the guidance, never GIF', () => {
    expect(TEXT_IMAGE_UPLOAD_MIMETYPES).toEqual([SupportedMimetype.Png, SupportedMimetype.Jpeg, SupportedMimetype.Svg]);
    expect(TEXT_IMAGE_UPLOAD_MIMETYPES).not.toContain(SupportedMimetype.Gif);
    expect(UPLOAD_ALLOWED_MIMETYPES[ConfigUpload.GuideImage]).toBe(TEXT_IMAGE_UPLOAD_MIMETYPES);
    expect(UPLOAD_ALLOWED_MIMETYPES[ConfigUpload.GuidanceImage]).toBe(TEXT_IMAGE_UPLOAD_MIMETYPES);
  });

  it('keeps the rendered proposal on PDF', () => {
    expect(UPLOAD_ALLOWED_MIMETYPES[UseCaseUpload.ProposalPDF]).toBe(PDF_UPLOAD_MIMETYPES);
  });

  it('gives the alert banner logo the full list', () => {
    expect(UPLOAD_ALLOWED_MIMETYPES[ConfigUpload.AlertBannerLogo]).toBe(ALL_UPLOAD_MIMETYPES);
  });

  describe('the Method A template', () => {
    it('takes a workbook and a delimited text file, and never a macro workbook', () => {
      expect(TEMPLATE_UPLOAD_MIMETYPES).toEqual([
        SupportedMimetype.MsExcelX,
        SupportedMimetype.Csv,
        SupportedMimetype.MsExcelLegacy,
      ]);
      expect(TEMPLATE_UPLOAD_MIMETYPES).not.toContain(SupportedMimetype.MsExcel);
    });

    // Windows reports Excel's own type for a .csv when Excel is installed, so the type cannot tell a .csv
    // from a .xls; the template reader refuses the .xls by its content.
    it("takes Excel's type for the text file Windows declares that way", () => {
      for (const list of [TEMPLATE_UPLOAD_MIMETYPES, MARKED_TEMPLATE_UPLOAD_MIMETYPES]) {
        expect(list).toContain(SupportedMimetype.MsExcelLegacy);
      }
      expect(ALL_UPLOAD_MIMETYPES).not.toContain(SupportedMimetype.MsExcelLegacy);
    });

    it("takes OpenDocument as well for the researcher's marked file", () => {
      expect(MARKED_TEMPLATE_UPLOAD_MIMETYPES).toContain(SupportedMimetype.OpendocumentSpreadsheet);
      expect(UPLOAD_ALLOWED_MIMETYPES[ApplicationUpload.VariableSelectionFile]).toBe(MARKED_TEMPLATE_UPLOAD_MIMETYPES);
    });

    it('accepts text/csv, which no upload route took before', () => {
      expect(ALL_UPLOAD_MIMETYPES).not.toContain(SupportedMimetype.Csv);
      for (const list of [TEMPLATE_UPLOAD_MIMETYPES, MARKED_TEMPLATE_UPLOAD_MIMETYPES]) {
        expect(list).toContain(SupportedMimetype.Csv);
      }
    });
  });
});
