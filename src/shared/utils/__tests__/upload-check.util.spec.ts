import { BadRequestException } from '@nestjs/common';
import { DirectUpload, UseCaseUpload } from 'src/modules/proposal/enums/upload-type.enum';
import { ApplicationUpload, ConfigUpload } from 'src/shared/enums/upload-purpose.enum';
import { ALL_UPLOAD_MIMETYPES, IMAGE_UPLOAD_MIMETYPES } from 'src/shared/constants/upload-types';
import { getUploadPathGroup, TypeMismatchRule, UPLOAD_PATH_RULES } from 'src/shared/constants/upload-path-group';
import { UploadPathGroup } from 'src/shared/enums/upload-path-group.enum';
import { ContentProbeResult, ProbeVerdict } from '../content-probe.util';
import { ContentTypeDetectionResult, ContentTypeVerdict } from '../detect-content-type.util';
import {
  decideUpload,
  getAllowedMimetypes,
  resolveUploadCheckMode,
  resolveUploadCheckModeFor,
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

describe('resolveUploadCheckModeFor', () => {
  // The Method A spreadsheets are read by the API, so a file that is not what it claims to be is read wrongly.
  it.each([ConfigUpload.VariableTemplate, ApplicationUpload.VariableSelectionFile])(
    'enforces for %s whatever the environment says',
    (purpose) => {
      expect(resolveUploadCheckModeFor(purpose, {})).toBe(UploadCheckMode.Enforce);
      expect(resolveUploadCheckModeFor(purpose, { UPLOAD_TYPE_CHECK_MODE: 'observe' })).toBe(UploadCheckMode.Enforce);
    },
  );

  it('leaves every other purpose with the configured mode', () => {
    expect(resolveUploadCheckModeFor(UseCaseUpload.ContractDraft, {})).toBe(UploadCheckMode.Observe);
    expect(resolveUploadCheckModeFor(UseCaseUpload.ContractDraft, { UPLOAD_TYPE_CHECK_MODE: 'enforce' })).toBe(
      UploadCheckMode.Enforce,
    );
  });

  // Decision 11: today's paths only log a mismatch by default; the data dictionary reports it in its own list.
  it.each([
    ...Object.values(DirectUpload),
    ...Object.values(UseCaseUpload),
    ConfigUpload.AlertBannerLogo,
    ConfigUpload.DataDictionaryWaveFile,
  ])('observes for %s by default', (purpose) => {
    expect(resolveUploadCheckModeFor(purpose, {})).toBe(UploadCheckMode.Observe);
  });
});

describe('UPLOAD_PATH_RULES, the one table of upload paths (S8)', () => {
  it('has a rule for every purpose', () => {
    const purposes = [
      ...Object.values(DirectUpload),
      ...Object.values(UseCaseUpload),
      ...Object.values(ConfigUpload),
      ...Object.values(ApplicationUpload),
    ];
    expect(Object.keys(UPLOAD_PATH_RULES).sort()).toEqual([...new Set(purposes)].sort());
  });

  it('keeps every path from before Phase 1, the alert banner logo included, open during an outage', () => {
    const existing = [...Object.values(DirectUpload), ...Object.values(UseCaseUpload), ConfigUpload.AlertBannerLogo];
    existing.forEach((purpose) => {
      expect([purpose, getUploadPathGroup(purpose)]).toEqual([purpose, UploadPathGroup.ProposalUploads]);
      expect([purpose, UPLOAD_PATH_RULES[purpose].typeMismatch]).toEqual([purpose, TypeMismatchRule.ByMode]);
    });
  });

  it('closes every Phase 1 path during an outage', () => {
    [
      ConfigUpload.DataDictionaryWaveFile,
      ConfigUpload.VariableTemplate,
      ConfigUpload.GuideImage,
      ConfigUpload.GuidanceImage,
      ApplicationUpload.VariableSelectionFile,
    ].forEach((purpose) =>
      expect([purpose, getUploadPathGroup(purpose)]).toEqual([purpose, UploadPathGroup.ConfigurationUploads]),
    );
  });

  it('treats bytes without a purpose as a path from before Phase 1', () => {
    expect(getUploadPathGroup(undefined)).toBe(UploadPathGroup.ProposalUploads);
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
