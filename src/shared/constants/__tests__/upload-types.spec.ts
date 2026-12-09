import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { DirectUpload, UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { ConfigUpload, UploadPurpose } from '../../enums/upload-purpose.enum';
import {
  ALL_UPLOAD_MIMETYPES,
  IMAGE_UPLOAD_MIMETYPES,
  PDF_UPLOAD_MIMETYPES,
  UPLOAD_ALLOWED_MIMETYPES,
} from '../upload-types';

const allPurposes: UploadPurpose[] = [
  ...Object.values(DirectUpload),
  ...Object.values(UseCaseUpload),
  ...Object.values(ConfigUpload),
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

  it('keeps the rendered proposal on PDF', () => {
    expect(UPLOAD_ALLOWED_MIMETYPES[UseCaseUpload.ProposalPDF]).toBe(PDF_UPLOAD_MIMETYPES);
  });

  it('gives the alert banner logo the full list', () => {
    expect(UPLOAD_ALLOWED_MIMETYPES[ConfigUpload.AlertBannerLogo]).toBe(ALL_UPLOAD_MIMETYPES);
  });
});
