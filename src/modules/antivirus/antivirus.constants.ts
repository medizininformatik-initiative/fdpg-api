export const ANTIVIRUS_CONFIG = 'ANTIVIRUS_CONFIG';

/**
 * Code defaults, one per antivirus variable, applied when that variable is absent. Deployment
 * overrides them per environment; the names and the defaults are the contract. Two of the six
 * variables are the outage policy, one per group of uploads.
 *
 * - AV_ENABLED (false): scanning stays off until an environment deliberately turns it on.
 * - AV_HOST ('clamav'): the Compose and Kubernetes service name, which an API container on the
 *   same network resolves. An API run on the host instead reaches the published port as
 *   127.0.0.1 and has to set the variable; the default is wrong for that case on purpose, because
 *   a deployed container is the normal one.
 * - AV_PORT (3310): the clamd TCP port.
 * - AV_TIMEOUT_MS (30000): the absolute deadline for one scan exchange, not a gap between bytes.
 * - AV_FAIL_OPEN_PROPOSAL_UPLOADS (true): a scan that cannot be completed still stores a file
 *   uploaded against a proposal, and records it as not scanned.
 * - AV_FAIL_OPEN_CONFIGURATION_UPLOADS (false): a scan that cannot be completed rejects an upload
 *   that configures the platform.
 *
 * UPLOAD_MAX_FILE_SIZE belongs to the same contract but has no default here: the one limit lives
 * with the upload constants, so the routes and the scan gate can never disagree about it.
 */
export const AV_DEFAULTS = {
  enabled: false,
  host: 'clamav',
  port: 3310,
  timeoutMs: 30_000,
  failOpenProposalUploads: true,
  failOpenConfigurationUploads: false,
} as const;

/** clamd sends one NUL-terminated reply per command. Bounds memory against a malfunctioning daemon. */
export const MAX_REPLY_BYTES = 1024;

/** INSTREAM chunk size, matching the source implementation. */
export const INSTREAM_CHUNK_SIZE = 4096;

/** Fixed string matched by monitoring. Must not change. */
export const SCANNER_UNAVAILABLE_MESSAGE = 'Antivirus scan service unavailable';

/**
 * A scan that produced no result at all. Rejected as firmly as an infection, and deliberately not
 * reported as one: nothing was detected, the scanner simply returned nothing to act on.
 */
export const NULL_RESULT_DESCRIPTION = 'the scanner returned no result';
