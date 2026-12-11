import { Counter, register } from 'prom-client';

/**
 * Counters are resolved through the default registry so repeated module instantiation, as happens
 * across test suites, reuses the existing metric instead of failing on a duplicate registration.
 */
const counter = (name: string, help: string, labelNames: string[] = []): Counter =>
  (register.getSingleMetric(name) as Counter) ?? new Counter({ name, help, labelNames });

/** outcome: clean | infected | unknown_result | scanner_failure | unreadable | disabled | rejected_oversize */
export const antivirus_scan_outcomes_total = counter(
  'antivirus_scan_outcomes_total',
  'Antivirus scan outcomes by result',
  ['outcome'],
);

/**
 * Files accepted without a completed scan. The only signal that would reveal an outage having been
 * survived rather than refused, so it must be scraped wherever telemetry is on.
 */
export const antivirus_unscanned_acceptances_total = counter(
  'antivirus_unscanned_acceptances_total',
  "Files stored without a completed antivirus scan because the upload purpose's path group fails open",
);

/**
 * Scans that ended with the daemon not having read the whole stream, either because it answered
 * that its stream limit was exceeded or because it stopped reading. A StreamMaxLength below
 * UPLOAD_MAX_FILE_SIZE is the usual cause and the one worth checking first, but it is not the only
 * thing that produces this signal, so a non-zero value calls for comparing the two settings rather
 * than proving they are wrong.
 */
export const antivirus_daemon_size_limit_total = counter(
  'antivirus_daemon_size_limit_total',
  'Scans in which the daemon did not read the whole stream, commonly a StreamMaxLength below UPLOAD_MAX_FILE_SIZE',
);
