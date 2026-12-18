import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { DirectUpload, UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { ALL_UPLOAD_MIMETYPES } from 'src/shared/constants/upload-types';
import { ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { ValidationException } from 'src/exceptions/validation/validation.exception';
import { createMulterOptions } from '../multer-options.util';

type FileFilter = (
  request: unknown,
  file: Express.Multer.File,
  callback: (error: Error | null, acceptFile: boolean) => void,
) => void;

const fileWith = (mimetype: string, originalname = 'file.bin'): Express.Multer.File =>
  ({ mimetype, originalname }) as Express.Multer.File;

const runFilter = (
  options: ReturnType<typeof createMulterOptions>,
  file: Express.Multer.File,
): { error: Error | null; accepted: boolean } => {
  let outcome = { error: null as Error | null, accepted: false };
  (options.fileFilter as unknown as FileFilter)({}, file, (error, accepted) => {
    outcome = { error, accepted };
  });
  return outcome;
};

describe('createMulterOptions', () => {
  describe('the accepted types of a route', () => {
    it('accepts what the single purpose accepts', () => {
      const options = createMulterOptions(UseCaseUpload.ReportUpload);

      expect(runFilter(options, fileWith(SupportedMimetype.Png)).accepted).toBe(true);
    });

    it('refuses what the single purpose does not accept', () => {
      const options = createMulterOptions(UseCaseUpload.ReportUpload);

      const outcome = runFilter(options, fileWith(SupportedMimetype.Pdf));

      expect(outcome.accepted).toBe(false);
      expect(outcome.error).toBeInstanceOf(ValidationException);
    });

    it('takes the union where a route serves several purposes', () => {
      // The purpose arrives in the request body, which is not reliably available while the file is
      // read, so the route has to accept anything any of its purposes accepts.
      const options = createMulterOptions([UseCaseUpload.ReportUpload, UseCaseUpload.ProposalPDF]);

      expect(runFilter(options, fileWith(SupportedMimetype.Png)).accepted).toBe(true);
      expect(runFilter(options, fileWith(SupportedMimetype.Pdf)).accepted).toBe(true);
      expect(runFilter(options, fileWith(SupportedMimetype.MsWordX)).accepted).toBe(false);
    });

    it('keeps the generic proposal route on the full list', () => {
      const options = createMulterOptions(Object.values(DirectUpload));

      for (const mimetype of ALL_UPLOAD_MIMETYPES) {
        expect(runFilter(options, fileWith(mimetype)).accepted).toBe(true);
      }
    });

    it('keeps the alert banner logo on the full list', () => {
      const options = createMulterOptions(ConfigUpload.AlertBannerLogo);

      expect(runFilter(options, fileWith(SupportedMimetype.Pdf)).accepted).toBe(true);
      expect(runFilter(options, fileWith(SupportedMimetype.Svg)).accepted).toBe(true);
    });
  });

  it('limits every route to what the ingress lets through', () => {
    expect(createMulterOptions(ConfigUpload.AlertBannerLogo).limits?.fileSize).toBe(24_000_000);
  });

  describe('the file name', () => {
    it('is re-read as utf-8 when the client sent it as latin-1', () => {
      const file = fileWith(SupportedMimetype.Pdf, Buffer.from('Prüfung.pdf', 'utf-8').toString('latin1'));

      runFilter(createMulterOptions(UseCaseUpload.ContractDraft), file);

      expect(file.originalname).toBe('Prüfung.pdf');
    });

    it('is left alone when it already holds characters outside latin-1', () => {
      const file = fileWith(SupportedMimetype.Pdf, '承認.pdf');

      runFilter(createMulterOptions(UseCaseUpload.ContractDraft), file);

      expect(file.originalname).toBe('承認.pdf');
    });
  });
});
