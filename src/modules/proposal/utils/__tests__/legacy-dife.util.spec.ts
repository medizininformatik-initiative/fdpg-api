import { BadRequestException } from '@nestjs/common';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { Role } from 'src/shared/enums/role.enum';
import {
  holdsLegacyDife,
  isConfiguredApplication,
  LEGACY_DIFE_NOT_OFFERED_MESSAGE,
  LEGACY_DIFE_READ_ONLY_MESSAGE,
  refuseNewLegacyDife,
  refuseWriteToLegacyDife,
} from '../legacy-dife.util';

describe('legacy DIfE (FDPG-26)', () => {
  const oldDife = { selectedDataSources: [PlatformIdentifier.LegacyDife] };
  const mixed = { selectedDataSources: [PlatformIdentifier.Mii, PlatformIdentifier.LegacyDife] };
  const mii = { selectedDataSources: [PlatformIdentifier.Mii], platform: PlatformIdentifier.Mii };
  const configuredDife = { selectedDataSources: [], configuredDataSources: [{ key: 'DIFE' }] };

  describe('holdsLegacyDife', () => {
    it('tells old and new DIfE apart by the field, never by the key', () => {
      expect(holdsLegacyDife(oldDife)).toBe(true);
      expect(holdsLegacyDife(mixed)).toBe(true);
      expect(holdsLegacyDife(mii)).toBe(false);
      expect(holdsLegacyDife(configuredDife)).toBe(false);
      expect(holdsLegacyDife(undefined)).toBe(false);
    });
  });

  describe('isConfiguredApplication', () => {
    it('is true only with a configured data source', () => {
      expect(isConfiguredApplication(configuredDife)).toBe(true);
      expect(isConfiguredApplication({ configuredDataSources: [] })).toBe(false);
      expect(isConfiguredApplication(null)).toBe(false);
    });
  });

  describe('refuseNewLegacyDife', () => {
    it('refuses the built-in DIfE on create, alone or with MII', () => {
      expect(() => refuseNewLegacyDife(oldDife)).toThrow(LEGACY_DIFE_NOT_OFFERED_MESSAGE);
      expect(() => refuseNewLegacyDife(mixed)).toThrow(BadRequestException);
    });

    it('refuses the DIfE platform on create', () => {
      expect(() => refuseNewLegacyDife({ platform: PlatformIdentifier.LegacyDife })).toThrow(BadRequestException);
    });

    it('refuses adding DIfE to an application that does not hold it', () => {
      expect(() => refuseNewLegacyDife(mixed, mii)).toThrow(LEGACY_DIFE_NOT_OFFERED_MESSAGE);
    });

    it('refuses the DIfE platform on an update of an application that does not hold DIfE (S11)', () => {
      expect(() => refuseNewLegacyDife({ ...mii, platform: PlatformIdentifier.LegacyDife }, mii)).toThrow(
        LEGACY_DIFE_NOT_OFFERED_MESSAGE,
      );
      expect(() => refuseNewLegacyDife({ platform: PlatformIdentifier.LegacyDife }, configuredDife)).toThrow(
        BadRequestException,
      );
    });

    it('lets an application whose stored platform is DIfE keep it', () => {
      expect(() =>
        refuseNewLegacyDife({ platform: PlatformIdentifier.LegacyDife }, { platform: PlatformIdentifier.LegacyDife }),
      ).not.toThrow();
    });

    it('lets an old DIfE application keep what it holds', () => {
      expect(() => refuseNewLegacyDife(oldDife, oldDife)).not.toThrow();
      expect(() => refuseNewLegacyDife({ platform: PlatformIdentifier.LegacyDife }, oldDife)).not.toThrow();
    });

    it('accepts MII and the configured DIfE', () => {
      expect(() => refuseNewLegacyDife(mii)).not.toThrow();
      expect(() => refuseNewLegacyDife(configuredDife)).not.toThrow();
    });
  });

  describe('refuseWriteToLegacyDife', () => {
    test.each([
      Role.Researcher,
      Role.RegisteringMember,
      Role.DizMember,
      Role.UacMember,
      Role.DataManagementOffice,
      Role.DataSourceAdmin,
      Role.Admin,
    ])('refuses every role outside the FDPG office (%p)', (role) => {
      expect(() => refuseWriteToLegacyDife(oldDife, { singleKnownRole: role })).toThrow(LEGACY_DIFE_READ_ONLY_MESSAGE);
      expect(() => refuseWriteToLegacyDife(mixed, { singleKnownRole: role })).toThrow(BadRequestException);
    });

    test.each([Role.FdpgMember, Role.DataSourceMember])('leaves the FDPG office its actions (%p)', (role) => {
      expect(() => refuseWriteToLegacyDife(oldDife, { singleKnownRole: role })).not.toThrow();
      expect(() => refuseWriteToLegacyDife(mixed, { singleKnownRole: role })).not.toThrow();
    });

    it('refuses a user without a known role', () => {
      expect(() => refuseWriteToLegacyDife(oldDife, { singleKnownRole: undefined })).toThrow(BadRequestException);
    });

    test.each([Role.Researcher, Role.DizMember, Role.DataManagementOffice])(
      'never locks MII or the configured DIfE (%p)',
      (role) => {
        expect(() => refuseWriteToLegacyDife(configuredDife, { singleKnownRole: role })).not.toThrow();
        expect(() => refuseWriteToLegacyDife(mii, { singleKnownRole: role })).not.toThrow();
      },
    );
  });
});
