import { ConfigService } from '@nestjs/config';
import { Role } from 'src/shared/enums/role.enum';

import { JwksProvider } from '../strategies/jwks.provider';
import { JwtStrategy } from '../strategies/jwt.strategy';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { LocationService } from 'src/modules/location/service/location.service';

describe('JwtStrategy', () => {
  let strategy: JwtStrategy;
  const configService = {
    get: jest.fn().mockReturnValue('MOCK'),
  };

  let jwksProvider = {
    provide: jest.fn().mockReturnValue('MOCK'),
  };

  let locationService = {
    findAll: jest.fn().mockReturnValue([{ _id: 'KUM' }]),
  };

  beforeEach(() => {
    strategy = new JwtStrategy(
      configService as unknown as ConfigService,
      jwksProvider as unknown as JwksProvider,
      locationService as unknown as LocationService,
    );
  });

  it('should be defined', () => {
    expect(strategy).toBeDefined();
  });

  describe('validate', () => {
    it('should extract the roles', async () => {
      let req = { headers: {} } as unknown as Request;
      req.headers['x-selected-role'] = Role.Researcher;
      const roles = [Role.Researcher];
      const payload = {
        sub: 'test-user-id',
        realm_access: {
          roles,
        },
      };
      const result = await strategy.validate(req, payload);

      expect(result.roles).toEqual(roles);
    });

    it('should extract data sources', async () => {
      let req = { headers: {} } as unknown as Request;
      req.headers['x-selected-role'] = Role.DataSourceMember;
      const roles = [Role.DataSourceMember];
      const dataSources = [PlatformIdentifier.LegacyDife, PlatformIdentifier.Mii];
      const assignedDataSources = dataSources.join(';');

      const payload = {
        sub: 'test-user-id',
        realm_access: {
          roles,
        },
        assignedDataSources,
      };

      const result = await strategy.validate(req, payload);
      expect(result.assignedDataSources).toEqual(dataSources);
    });

    it('should keep every data source key, including keys that are not a platform identifier', async () => {
      let req = { headers: {} } as unknown as Request;
      req.headers['x-selected-role'] = Role.DataSourceAdmin;
      const payload = {
        sub: 'test-user-id',
        realm_access: {
          roles: [Role.DataSourceAdmin],
        },
        assignedDataSources: ' gemtex; RKI_PANEL;;dife;GEMTEX ',
      };

      const result = await strategy.validate(req, payload);
      expect(result.dataSourceKeys).toEqual(['GEMTEX', 'RKI_PANEL', 'DIFE']);
      expect(result.assignedDataSources).toEqual([PlatformIdentifier.LegacyDife]);
      expect(result.singleKnownRole).toEqual(Role.DataSourceAdmin);
    });

    it('should read the claim as a list when Keycloak sends it from a multivalued mapper (S11)', async () => {
      const req = { headers: { 'x-selected-role': Role.FdpgMember } } as unknown as Request;
      const payload = {
        sub: 'test-user-id',
        realm_access: { roles: [Role.FdpgMember] },
        assignedDataSources: ['mii', ' GEMTEX;dife ', 'GEMTEX'],
      };

      const result = await strategy.validate(req, payload);
      expect(result.dataSourceKeys).toEqual(['MII', 'GEMTEX', 'DIFE']);
      expect(result.assignedDataSources).toEqual([PlatformIdentifier.Mii, PlatformIdentifier.LegacyDife]);
    });

    it('should give no data source keys when the claim is missing', async () => {
      let req = { headers: {} } as unknown as Request;
      req.headers['x-selected-role'] = Role.DataSourceAdmin;
      const payload = {
        sub: 'test-user-id',
        realm_access: {
          roles: [Role.DataSourceAdmin],
        },
      };

      const result = await strategy.validate(req, payload);
      expect(result.dataSourceKeys).toEqual([]);
    });

    it('should automatically set the data source for fdpg members', async () => {
      let req = { headers: {} } as unknown as Request;
      req.headers['x-selected-role'] = Role.FdpgMember;
      const roles = [Role.FdpgMember];
      const expectedDataSources = [PlatformIdentifier.Mii];
      const assignedDataSources = undefined;

      const payload = {
        sub: 'test-user-id',
        realm_access: {
          roles,
        },
        assignedDataSources,
      };

      const result = await strategy.validate(req, payload);
      expect(result.assignedDataSources).toEqual(expectedDataSources);
    });

    test.each([Role.DizMember, Role.Researcher])('should detect if the role is from a location', async (role: Role) => {
      let req = { headers: {} } as unknown as Request;
      req.headers['x-selected-role'] = role;
      const payload = {
        sub: 'test-user-id',
        realm_access: {
          roles: [role],
        },
      };
      const expected = role === Role.DizMember ? true : false;
      const result = await strategy.validate(req, payload);
      expect(result.isFromLocation).toEqual(expected);
    });

    test.each(['KUM', 'nope'])('should detect if the location is known', async (location: string) => {
      let req = { headers: {} } as unknown as Request;
      req.headers['x-selected-role'] = Role.Researcher;
      const payload = {
        sub: 'test-user-id',
        MII_LOCATION: location,
      };
      const expected = location === 'KUM' ? true : false;
      const result = await strategy.validate(req, payload);
      expect(result.isKnownLocation).toEqual(expected);
    });
  });
});
