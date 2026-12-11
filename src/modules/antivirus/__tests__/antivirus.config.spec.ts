import { ConfigService } from '@nestjs/config';
import { EnvironmentValueError } from 'src/shared/utils/env-parse.util';
import { MAX_UPLOAD_BYTES } from 'src/shared/constants/upload-types';
import { buildAntivirusConfig } from '../antivirus.config';
import { AV_DEFAULTS } from '../antivirus.constants';

const configServiceFor = (values: Record<string, string>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

describe('buildAntivirusConfig', () => {
  it('applies every code default on an empty configuration', () => {
    const config = buildAntivirusConfig(configServiceFor({}));

    expect(config).toEqual({
      enabled: false,
      host: 'clamav',
      port: 3310,
      timeoutMs: 30000,
      uploadMaxFileSize: 24000000,
      failOpenProposalUploads: true,
      failOpenConfigurationUploads: false,
    });
    expect(config.uploadMaxFileSize).toBe(MAX_UPLOAD_BYTES);
  });

  it('applies each override', () => {
    const config = buildAntivirusConfig(
      configServiceFor({
        AV_ENABLED: 'true',
        AV_HOST: 'scanner.internal',
        AV_PORT: '3311',
        AV_TIMEOUT_MS: '5000',
        UPLOAD_MAX_FILE_SIZE: '24000000',
        AV_FAIL_OPEN_PROPOSAL_UPLOADS: 'false',
        AV_FAIL_OPEN_CONFIGURATION_UPLOADS: 'true',
      }),
    );

    expect(config).toEqual({
      enabled: true,
      host: 'scanner.internal',
      port: 3311,
      timeoutMs: 5000,
      uploadMaxFileSize: 24000000,
      failOpenProposalUploads: false,
      failOpenConfigurationUploads: true,
    });
  });

  it.each(['TRUE', 'True', 'tRuE'])('parses the boolean %s case-insensitively', (raw) => {
    expect(buildAntivirusConfig(configServiceFor({ AV_ENABLED: raw })).enabled).toBe(true);
  });

  it.each(['FALSE', 'False'])('parses the boolean %s case-insensitively', (raw) => {
    expect(buildAntivirusConfig(configServiceFor({ AV_ENABLED: raw })).enabled).toBe(false);
  });

  /**
   * One setting per group of uploads. The defaults differ because the groups differ: MII relies
   * on the proposal uploads, so those may not start refusing during an outage.
   */
  describe('the outage policy of each group', () => {
    it('defaults to fail-open for the proposal uploads and fail-closed for the configuration uploads', () => {
      const config = buildAntivirusConfig(configServiceFor({}));

      expect(config.failOpenProposalUploads).toBe(true);
      expect(config.failOpenConfigurationUploads).toBe(false);
    });

    it('restricts the proposal uploads when the client asks for it, without a release', () => {
      expect(
        buildAntivirusConfig(configServiceFor({ AV_FAIL_OPEN_PROPOSAL_UPLOADS: 'false' })).failOpenProposalUploads,
      ).toBe(false);
    });

    it('opens the configuration uploads only when set explicitly', () => {
      expect(
        buildAntivirusConfig(configServiceFor({ AV_FAIL_OPEN_CONFIGURATION_UPLOADS: 'true' }))
          .failOpenConfigurationUploads,
      ).toBe(true);
    });

    it('reads each variable independently of the other', () => {
      const config = buildAntivirusConfig(configServiceFor({ AV_FAIL_OPEN_CONFIGURATION_UPLOADS: 'true' }));

      expect(config.failOpenProposalUploads).toBe(true);
      expect(config.failOpenConfigurationUploads).toBe(true);
    });
  });

  describe('AV_HOST', () => {
    it('falls back to the service name when the variable is absent', () => {
      expect(buildAntivirusConfig(configServiceFor({})).host).toBe('clamav');
      expect(buildAntivirusConfig(configServiceFor({})).host).toBe(AV_DEFAULTS.host);
    });

    it.each(['clamav', '127.0.0.1', 'scanner.internal', '::1'])('accepts %p', (raw) => {
      expect(buildAntivirusConfig(configServiceFor({ AV_HOST: raw })).host).toBe(raw);
    });

    it('trims surrounding whitespace rather than failing on it', () => {
      expect(buildAntivirusConfig(configServiceFor({ AV_HOST: '  clamav  ' })).host).toBe('clamav');
    });

    /**
     * A present but unusable value is a deployment mistake. Substituting the default would send
     * scans to a host nobody configured and give no sign that the setting was ignored.
     */
    it.each(['', ' ', '  ', 'clam av', 'http://clamav'])('rejects %p naming the variable', (raw) => {
      expect(() => buildAntivirusConfig(configServiceFor({ AV_HOST: raw }))).toThrow(EnvironmentValueError);
      expect(() => buildAntivirusConfig(configServiceFor({ AV_HOST: raw }))).toThrow(/AV_HOST/);
    });

    it('does not fall back to the default on an empty value', () => {
      expect(() => buildAntivirusConfig(configServiceFor({ AV_HOST: '' }))).toThrow();
    });
  });

  describe('bounded numbers', () => {
    it.each(['0', '65536', '99999'])('rejects AV_PORT=%p as out of range', (raw) => {
      expect(() => buildAntivirusConfig(configServiceFor({ AV_PORT: raw }))).toThrow(/AV_PORT/);
    });

    it.each(['1', '3310', '65535'])('accepts AV_PORT=%p', (raw) => {
      expect(buildAntivirusConfig(configServiceFor({ AV_PORT: raw })).port).toBe(Number(raw));
    });

    it('rejects a zero AV_TIMEOUT_MS, which would expire every scan deadline immediately', () => {
      expect(() => buildAntivirusConfig(configServiceFor({ AV_TIMEOUT_MS: '0' }))).toThrow(/AV_TIMEOUT_MS/);
    });

    it('rejects a zero UPLOAD_MAX_FILE_SIZE, which would reject every upload', () => {
      expect(() => buildAntivirusConfig(configServiceFor({ UPLOAD_MAX_FILE_SIZE: '0' }))).toThrow(
        /UPLOAD_MAX_FILE_SIZE/,
      );
    });
  });

  describe('invalid values', () => {
    it.each(['1', 'yes', 'on', '', 'maybe'])('rejects AV_ENABLED=%p naming the variable', (raw) => {
      expect(() => buildAntivirusConfig(configServiceFor({ AV_ENABLED: raw }))).toThrow(EnvironmentValueError);
      expect(() => buildAntivirusConfig(configServiceFor({ AV_ENABLED: raw }))).toThrow(/AV_ENABLED/);
    });

    it.each(['0', '1', 'on', 'enabled'])('rejects AV_FAIL_OPEN_PROPOSAL_UPLOADS=%p naming the variable', (raw) => {
      expect(() => buildAntivirusConfig(configServiceFor({ AV_FAIL_OPEN_PROPOSAL_UPLOADS: raw }))).toThrow(
        /AV_FAIL_OPEN_PROPOSAL_UPLOADS/,
      );
    });

    it.each(['0', '1', 'on', 'enabled'])('rejects AV_FAIL_OPEN_CONFIGURATION_UPLOADS=%p naming the variable', (raw) => {
      expect(() => buildAntivirusConfig(configServiceFor({ AV_FAIL_OPEN_CONFIGURATION_UPLOADS: raw }))).toThrow(
        /AV_FAIL_OPEN_CONFIGURATION_UPLOADS/,
      );
    });

    it.each(['abc', '33.1', '-1', ''])('rejects AV_PORT=%p naming the variable', (raw) => {
      expect(() => buildAntivirusConfig(configServiceFor({ AV_PORT: raw }))).toThrow(/AV_PORT/);
    });

    it('rejects a non-numeric UPLOAD_MAX_FILE_SIZE naming the variable', () => {
      expect(() => buildAntivirusConfig(configServiceFor({ UPLOAD_MAX_FILE_SIZE: '24MB' }))).toThrow(
        /UPLOAD_MAX_FILE_SIZE/,
      );
    });

    it('never silently falls back to a default', () => {
      expect(() => buildAntivirusConfig(configServiceFor({ AV_ENABLED: 'nope' }))).toThrow();
    });
  });
});
