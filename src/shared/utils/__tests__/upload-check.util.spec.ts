import { BadRequestException } from '@nestjs/common';
import { UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { ALL_UPLOAD_MIMETYPES, IMAGE_UPLOAD_MIMETYPES } from 'src/shared/constants/upload-types';
import { ContentProbeResult, ProbeVerdict } from '../content-probe.util';
import { ContentTypeDetectionResult, ContentTypeVerdict } from '../detect-content-type.util';
import {
  decideUpload,
  getAllowedMimetypes,
  resolveUploadCheckMode,
  UploadCheckMode,
  UploadDecision,
} from '../upload-check.util';

const detection = (verdict: ContentTypeVerdict): ContentTypeDetectionResult => ({
  verdict,
  detectionFailed: false,
});

const probe = (verdict: ProbeVerdict): ContentProbeResult => ({ verdict, detail: 'detail' });

describe('resolveUploadCheckMode', () => {
  it('observes when nothing is set', () => {
    expect(resolveUploadCheckMode({})).toBe(UploadCheckMode.Observe);
  });

  it('enforces when asked to', () => {
    expect(resolveUploadCheckMode({ UPLOAD_TYPE_CHECK_MODE: 'enforce' })).toBe(UploadCheckMode.Enforce);
  });

  it('tolerates case and surrounding whitespace', () => {
    expect(resolveUploadCheckMode({ UPLOAD_TYPE_CHECK_MODE: ' Enforce ' })).toBe(UploadCheckMode.Enforce);
  });

  it('observes on a value it does not know, so a typo never starts refusing files', () => {
    expect(resolveUploadCheckMode({ UPLOAD_TYPE_CHECK_MODE: 'enforced' })).toBe(UploadCheckMode.Observe);
  });
});

describe('getAllowedMimetypes', () => {
  it('returns the list of the purpose', () => {
    expect(getAllowedMimetypes(UseCaseUpload.ContractDraft)).toBe(ALL_UPLOAD_MIMETYPES);
    expect(getAllowedMimetypes(UseCaseUpload.ReportUpload)).toBe(IMAGE_UPLOAD_MIMETYPES);
  });

  it('refuses a purpose that has no list', () => {
    expect(() => getAllowedMimetypes('NOT_A_PURPOSE' as unknown as UseCaseUpload)).toThrow(BadRequestException);
  });

  it('refuses a purpose named after an object property', () => {
    expect(() => getAllowedMimetypes('constructor' as unknown as UseCaseUpload)).toThrow(BadRequestException);
  });
});

describe('decideUpload', () => {
  it('accepts a signature that matches', () => {
    expect(decideUpload(UploadCheckMode.Enforce, detection(ContentTypeVerdict.Match)).decision).toBe(
      UploadDecision.Accept,
    );
  });

  it('accepts a documented alias', () => {
    expect(decideUpload(UploadCheckMode.Enforce, detection(ContentTypeVerdict.Alias)).decision).toBe(
      UploadDecision.Accept,
    );
  });

  it('accepts a file nothing could be concluded about', () => {
    expect(decideUpload(UploadCheckMode.Enforce, detection(ContentTypeVerdict.Inconclusive)).decision).toBe(
      UploadDecision.Accept,
    );
  });

  it('accepts a file whose probe reached no conclusion', () => {
    const result = decideUpload(
      UploadCheckMode.Enforce,
      detection(ContentTypeVerdict.Inconclusive),
      probe(ProbeVerdict.Unknown),
    );

    expect(result.decision).toBe(UploadDecision.Accept);
  });

  it('refuses a contradicting signature in enforce mode', () => {
    const result = decideUpload(UploadCheckMode.Enforce, detection(ContentTypeVerdict.Mismatch));

    expect(result.decision).toBe(UploadDecision.RefuseContentTypeMismatch);
    expect(result.reason).toBeDefined();
  });

  it('only records a contradicting signature in observe mode', () => {
    const result = decideUpload(UploadCheckMode.Observe, detection(ContentTypeVerdict.Mismatch));

    expect(result.decision).toBe(UploadDecision.Accept);
    expect(result.observedOnly).toBe(true);
  });

  it('refuses content the probe contradicts in enforce mode', () => {
    const result = decideUpload(
      UploadCheckMode.Enforce,
      detection(ContentTypeVerdict.Inconclusive),
      probe(ProbeVerdict.Contradicted),
    );

    expect(result.decision).toBe(UploadDecision.RefuseContentTypeMismatch);
    expect(result.reason).toBe('detail');
  });

  it('only records contradicting content in observe mode', () => {
    const result = decideUpload(
      UploadCheckMode.Observe,
      detection(ContentTypeVerdict.Inconclusive),
      probe(ProbeVerdict.Contradicted),
    );

    expect(result.decision).toBe(UploadDecision.Accept);
    expect(result.observedOnly).toBe(true);
  });
});
