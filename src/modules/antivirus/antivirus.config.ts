import { ConfigService } from '@nestjs/config';
import { MAX_UPLOAD_BYTES } from 'src/shared/constants/upload-types';
import { parseBooleanEnv, parseHostEnv, parseIntegerEnv } from 'src/shared/utils/env-parse.util';
import { AV_DEFAULTS } from './antivirus.constants';

export interface AntivirusConfig {
  enabled: boolean;
  host: string;
  port: number;
  timeoutMs: number;
  uploadMaxFileSize: number;
  failOpenProposalUploads: boolean;
  failOpenConfigurationUploads: boolean;
}

/**
 * Reads the seven scanning variables once. Names and defaults are the contract shared with
 * deployment tooling: no aliases, no additional variables. Every one of them has a default, so an
 * environment that sets none starts with scanning off. A value that is present but unusable fails
 * startup instead of falling back to that default.
 */
export const buildAntivirusConfig = (configService: ConfigService): AntivirusConfig => ({
  enabled: parseBooleanEnv('AV_ENABLED', configService.get<string>('AV_ENABLED'), AV_DEFAULTS.enabled),
  host: parseHostEnv('AV_HOST', configService.get<string>('AV_HOST'), AV_DEFAULTS.host),
  port: parseIntegerEnv('AV_PORT', configService.get<string>('AV_PORT'), AV_DEFAULTS.port, { min: 1, max: 65_535 }),
  timeoutMs: parseIntegerEnv('AV_TIMEOUT_MS', configService.get<string>('AV_TIMEOUT_MS'), AV_DEFAULTS.timeoutMs, {
    min: 1,
  }),
  uploadMaxFileSize: parseIntegerEnv(
    'UPLOAD_MAX_FILE_SIZE',
    configService.get<string>('UPLOAD_MAX_FILE_SIZE'),
    MAX_UPLOAD_BYTES,
    { min: 1 },
  ),
  failOpenProposalUploads: parseBooleanEnv(
    'AV_FAIL_OPEN_PROPOSAL_UPLOADS',
    configService.get<string>('AV_FAIL_OPEN_PROPOSAL_UPLOADS'),
    AV_DEFAULTS.failOpenProposalUploads,
  ),
  failOpenConfigurationUploads: parseBooleanEnv(
    'AV_FAIL_OPEN_CONFIGURATION_UPLOADS',
    configService.get<string>('AV_FAIL_OPEN_CONFIGURATION_UPLOADS'),
    AV_DEFAULTS.failOpenConfigurationUploads,
  ),
});
