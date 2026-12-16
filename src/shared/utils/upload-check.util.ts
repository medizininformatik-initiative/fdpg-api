import { BadRequestException } from '@nestjs/common';
import { SupportedMimetype } from 'src/modules/proposal/enums/supported-mime-type.enum';
import { UPLOAD_ALLOWED_MIMETYPES } from '../constants/upload-types';
import { TypeMismatchRule, UPLOAD_PATH_RULES } from '../constants/upload-path-group';
import { UploadPurpose } from '../enums/upload-purpose.enum';
import { ContentProbeResult, ProbeVerdict } from './content-probe.util';
import { ContentTypeDetectionResult, ContentTypeVerdict } from './detect-content-type.util';

export const UPLOAD_TYPE_CHECK_MODE = 'UPLOAD_TYPE_CHECK_MODE';

export enum UploadCheckMode {
  /** A content-type mismatch is logged and the upload continues. */
  Observe = 'observe',
  /** A content-type mismatch is refused. */
  Enforce = 'enforce',
}

export type UploadEnvironment = Record<string, string | undefined>;

/**
 * The mode of the paths whose rule follows the setting (`TypeMismatchRule.ByMode`). Only `enforce` refuses, in
 * any case; anything else, a typo included, observes, so no misconfiguration can make those paths start
 * refusing files. `enforce` there is an operator's explicit choice against PHASE1-RULES decision 11.
 *
 * Read on every call: the configuration module puts the `.env` files into `process.env` only
 * after this module has been imported.
 */
export const resolveUploadCheckMode = (environment: UploadEnvironment = process.env): UploadCheckMode =>
  environment[UPLOAD_TYPE_CHECK_MODE]?.trim().toLowerCase() === UploadCheckMode.Enforce
    ? UploadCheckMode.Enforce
    : UploadCheckMode.Observe;

/** The mode one upload runs under, as the purpose's row of `UPLOAD_PATH_RULES` decides. */
export const resolveUploadCheckModeFor = (
  purpose: UploadPurpose,
  environment: UploadEnvironment = process.env,
): UploadCheckMode =>
  UPLOAD_PATH_RULES[purpose]?.typeMismatch === TypeMismatchRule.Refuse
    ? UploadCheckMode.Enforce
    : resolveUploadCheckMode(environment);

export const getAllowedMimetypes = (purpose: UploadPurpose): readonly SupportedMimetype[] => {
  // The purpose of a direct upload comes from the request body. Guessing a list for an unknown one
  // would be choosing it on the caller's behalf.
  if (!Object.prototype.hasOwnProperty.call(UPLOAD_ALLOWED_MIMETYPES, purpose)) {
    throw new BadRequestException(`Unknown upload purpose: "${String(purpose)}"`);
  }
  return UPLOAD_ALLOWED_MIMETYPES[purpose];
};

export enum UploadDecision {
  Accept = 'accept',
  RefuseContentTypeMismatch = 'refuse-content-type-mismatch',
}

export interface UploadDecisionResult {
  decision: UploadDecision;
  /** True when a mismatch was found but the mode only observes. */
  observedOnly: boolean;
  /** Content-free reason for the log and for the error message. */
  reason?: string;
}

/**
 * A match or a documented alias is accepted. A contradiction is refused in `enforce` mode and
 * logged in `observe` mode. Nothing is ever refused for being undetectable: a file whose type
 * leaves no signature reaches the probe, and an inconclusive probe accepts.
 */
export const decideUpload = (
  mode: UploadCheckMode,
  detection: ContentTypeDetectionResult,
  probe?: ContentProbeResult,
): UploadDecisionResult => {
  const contradicted =
    detection.verdict === ContentTypeVerdict.Mismatch || probe?.verdict === ProbeVerdict.Contradicted;

  if (!contradicted) {
    return { decision: UploadDecision.Accept, observedOnly: false };
  }

  const reason =
    detection.verdict === ContentTypeVerdict.Mismatch
      ? 'file signature does not match the declared type'
      : (probe?.detail ?? 'file content does not match the declared type');

  if (mode === UploadCheckMode.Enforce) {
    return { decision: UploadDecision.RefuseContentTypeMismatch, observedOnly: false, reason };
  }

  return { decision: UploadDecision.Accept, observedOnly: true, reason };
};
