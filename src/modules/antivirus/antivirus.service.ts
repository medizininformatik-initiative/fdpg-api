import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import {
  FileTooLargeException,
  InternalUploadErrorException,
  VirusDetectedException,
  VirusScannerUnavailableException,
} from 'src/exceptions/upload/upload.exception';
import { getUploadPathGroup } from 'src/shared/constants/upload-path-group';
import { UploadPathGroup } from 'src/shared/enums/upload-path-group.enum';
import { UploadPurpose } from 'src/shared/enums/upload-purpose.enum';
import { sanitizeForLog } from 'src/shared/utils/sanitize-for-log.util';
import { ANTIVIRUS_CONFIG, MAX_REPLY_BYTES, NULL_RESULT_DESCRIPTION } from './antivirus.constants';
import { AntivirusConfig } from './antivirus.config';
import { ClamAvClient, ScanResult, ScanVerdict } from './clamav.client';
import {
  antivirus_daemon_size_limit_total,
  antivirus_scan_outcomes_total,
  antivirus_unscanned_acceptances_total,
} from './antivirus.metrics';

/** The subset of a Multer file the gate needs, so internally generated files fit without casting. */
export type ScannableFile = Pick<Express.Multer.File, 'buffer' | 'size' | 'originalname'>;

export interface ScanGateOptions {
  /** Short identifier for the log line, typically the blob name. */
  context?: string;
  /**
   * What the file is being uploaded for. Its group is the only thing that decides what an outage
   * does to this upload. Absent for bytes promoted between buckets, which belong to the group of
   * the paths that admitted them.
   */
  purpose?: UploadPurpose;
}

/**
 * What the gate concluded about a file it accepted. Returned rather than inferred from
 * configuration, so the caller records what actually happened to this file.
 */
export interface ScanGateResult {
  /** True only when a scan ran and returned a clean verdict. */
  scanned: boolean;
}

const SCANNED: ScanGateResult = Object.freeze({ scanned: true });
const NOT_SCANNED: ScanGateResult = Object.freeze({ scanned: false });

@Injectable()
export class AntivirusService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AntivirusService.name);
  private readonly client: ClamAvClient;
  private ready = false;

  constructor(@Inject(ANTIVIRUS_CONFIG) private readonly config: AntivirusConfig) {
    this.client = new ClamAvClient({
      host: this.config.host,
      port: this.config.port,
      timeoutMs: this.config.timeoutMs,
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    this.logResolvedConfiguration();

    if (!this.config.enabled) {
      return;
    }

    // A failed probe never prevents startup: the daemon legitimately takes minutes to load its
    // signature database, and crash-looping through that window would be worse than starting
    // unready. The flag is observability only and never gates an upload.
    this.ready = await this.client.ping();

    if (this.ready) {
      this.logger.log(`Antivirus scanner reachable at ${this.config.host}:${this.config.port}`);
    } else {
      this.logger.warn(
        `Antivirus scanner not reachable at ${this.config.host}:${this.config.port} at startup. ` +
          'Uploads are still scanned for real; the service starts anyway.',
      );
    }
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  isReady(): boolean {
    return this.ready;
  }

  /**
   * The scan gate. Returns normally only when the file may be persisted; otherwise throws the
   * upload exception carrying the outcome. Nothing may be written before this resolves.
   */
  async assertFileIsAcceptable(file: ScannableFile, options: ScanGateOptions = {}): Promise<ScanGateResult> {
    const filename = sanitizeForLog(file?.originalname);
    const context = sanitizeForLog(options.context);

    this.assertSizeWithinLimit(file, filename);

    if (!this.config.enabled) {
      antivirus_scan_outcomes_total.inc({ outcome: 'disabled' });
      return NOT_SCANNED;
    }

    if (!Buffer.isBuffer(file?.buffer)) {
      antivirus_scan_outcomes_total.inc({ outcome: 'unreadable' });
      this.logger.error(`Failed to read uploaded file before scanning: ${filename} (${context})`);
      throw new InternalUploadErrorException();
    }

    const purpose = options.purpose ? `, purpose ${options.purpose}` : '';
    this.logger.log(`Scanning ${filename} (${file.buffer.length} bytes, ${context}${purpose})`);

    let result: ScanResult;
    try {
      result = await this.client.scan(file.buffer);
    } catch (error) {
      result = { verdict: ScanVerdict.Failure, failureReason: `client error: ${(error as Error).message}` };
    }

    // Rejected like an infection, but counted and logged as its own outcome. Reporting it as
    // malware would put a detection that never happened into the metrics and the logs.
    if (!result) {
      antivirus_scan_outcomes_total.inc({ outcome: 'unknown_result' });
      this.logger.error(`Rejecting ${filename} (${context}): ${NULL_RESULT_DESCRIPTION}`);
      throw new VirusDetectedException();
    }

    if (result.verdict === ScanVerdict.Infected) {
      antivirus_scan_outcomes_total.inc({ outcome: 'infected' });
      this.logger.warn(`Virus detected: ${sanitizeForLog(result.signature)} in ${filename} (${context})`);
      throw new VirusDetectedException();
    }

    // Acceptance requires an explicit clean verdict. Any verdict introduced later therefore
    // reaches scanner-failure handling instead of being accepted by falling through.
    if (result.verdict !== ScanVerdict.Clean) {
      const failure =
        result.verdict === ScanVerdict.Failure
          ? result
          : { ...result, failureReason: `unexpected scan verdict: ${result.verdict}` };
      this.handleScannerFailure(failure, filename, context, getUploadPathGroup(options.purpose));
      return NOT_SCANNED;
    }

    antivirus_scan_outcomes_total.inc({ outcome: 'clean' });
    this.logger.log(`Clean verdict for ${filename} (${context})`);
    return SCANNED;
  }

  /**
   * Scans every file before any of them is written, so one infected file in a multi-file request
   * leaves nothing persisted.
   */
  async assertFilesAreAcceptable(files: ScannableFile[], options: ScanGateOptions = {}): Promise<void> {
    for (const file of files ?? []) {
      await this.assertFileIsAcceptable(file, options);
    }
  }

  private assertSizeWithinLimit(file: ScannableFile, filename: string): void {
    const size = file?.size ?? (Buffer.isBuffer(file?.buffer) ? file.buffer.length : 0);

    // Enforced before any scan and independently of AV_ENABLED. The scanner is not contacted.
    if (size > this.config.uploadMaxFileSize) {
      antivirus_scan_outcomes_total.inc({ outcome: 'rejected_oversize' });
      this.logger.warn(`File too large (limit: ${this.config.uploadMaxFileSize} bytes): ${filename} is ${size} bytes`);
      throw new FileTooLargeException(this.config.uploadMaxFileSize);
    }
  }

  /**
   * The only place the outage policy is consulted. It is reachable solely from the
   * scanner-failure branch, so no change here can let a detected infection through.
   */
  private handleScannerFailure(result: ScanResult, filename: string, context: string, group: UploadPathGroup): void {
    const rawReply = sanitizeForLog(result.rawReply, MAX_REPLY_BYTES);
    const detail = `${sanitizeForLog(result.failureReason)}${rawReply ? ` | raw reply: "${rawReply}"` : ''}`;

    // Two shapes of the same refusal. The daemon answers "size limit exceeded" and closes, but
    // closing with the rest of the stream still unread resets the connection, and the reset
    // discards the reply before it can be read. The refusal is then visible only as a write that
    // failed before the stream was complete.
    if (/size limit exceeded/i.test(rawReply) || result.streamRefused) {
      antivirus_daemon_size_limit_total.inc();
      this.logger.error(
        `The daemon did not read the whole stream for ${filename} (${context}). A StreamMaxLength below ` +
          `UPLOAD_MAX_FILE_SIZE (${this.config.uploadMaxFileSize}) is the usual cause, but a daemon restart, ` +
          'a resource limit or a dropped connection produce the same signal. Compare the running ' +
          "daemon's StreamMaxLength with UPLOAD_MAX_FILE_SIZE before concluding which it was.",
      );
    }

    antivirus_scan_outcomes_total.inc({ outcome: 'scanner_failure' });

    if (!this.failsOpen(group)) {
      this.logger.error(`Antivirus scan could not be performed for ${filename} (${context}): ${detail}`);
      throw new VirusScannerUnavailableException();
    }

    antivirus_unscanned_acceptances_total.inc();
    this.logger.warn(
      `Accepting ${filename} (${context}) UNSCANNED because the ${group} group fails open and the scan could not be performed: ${detail}`,
    );
  }

  private failsOpen(group: UploadPathGroup): boolean {
    return group === UploadPathGroup.ConfigurationUploads
      ? this.config.failOpenConfigurationUploads
      : this.config.failOpenProposalUploads;
  }

  private logResolvedConfiguration(): void {
    if (!this.config.enabled) {
      this.logger.log(
        `Antivirus scanning is DISABLED (AV_ENABLED=false). Uploads are stored unscanned. ` +
          `UPLOAD_MAX_FILE_SIZE=${this.config.uploadMaxFileSize}`,
      );
      return;
    }

    this.logger.log(
      `Antivirus scanner configuration: AV_HOST=${this.config.host} AV_PORT=${this.config.port} ` +
        `AV_TIMEOUT_MS=${this.config.timeoutMs} UPLOAD_MAX_FILE_SIZE=${this.config.uploadMaxFileSize}`,
    );
    this.logger.log(
      `Antivirus policy: ${UploadPathGroup.ProposalUploads}=${this.policyName(UploadPathGroup.ProposalUploads)} ` +
        `${UploadPathGroup.ConfigurationUploads}=${this.policyName(UploadPathGroup.ConfigurationUploads)}`,
    );

    if (this.config.failOpenProposalUploads) {
      this.logger.warn(
        'AV_FAIL_OPEN_PROPOSAL_UPLOADS is enabled: a file uploaded against a proposal is stored unscanned ' +
          'whenever the scanner cannot be reached, and recorded as not scanned. Infected files are refused regardless.',
      );
    }
  }

  private policyName(group: UploadPathGroup): string {
    return this.failsOpen(group) ? 'FAIL_OPEN' : 'FAIL_CLOSED';
  }
}
