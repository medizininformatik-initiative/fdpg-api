export { AntivirusModule } from './antivirus.module';
export { AntivirusService } from './antivirus.service';
export type { ScannableFile, ScanGateOptions, ScanGateResult } from './antivirus.service';
export { ClamAvClient, ScanVerdict } from './clamav.client';
export type { ScanResult } from './clamav.client';
export { AntivirusConfig, buildAntivirusConfig } from './antivirus.config';
export { ANTIVIRUS_CONFIG, AV_DEFAULTS, SCANNER_UNAVAILABLE_MESSAGE } from './antivirus.constants';
