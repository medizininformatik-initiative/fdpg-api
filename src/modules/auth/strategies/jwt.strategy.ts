import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';
import { JwksProvider } from './jwks.provider';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
import { LocationService } from 'src/modules/location/service/location.service';

interface JwtPayload {
  sub: string;
  given_name?: string;
  family_name?: string;
  name?: string;
  email?: string;
  preferred_username?: string;
  email_verified?: boolean;
  MII_LOCATION?: string;
  assignedDataSources?: string;
  realm_access?: { roles?: Role[] };
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    protected readonly configService: ConfigService,
    protected readonly jwksProvider: JwksProvider,
    protected readonly locationService: LocationService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      issuer: `${configService.get('KEYCLOAK_HOST')}/auth/realms/${configService.get('KEYCLOAK_REALM')}`,
      algorithms: ['RS256'],
      secretOrKeyProvider: jwksProvider.provide(),
      passReqToCallback: true,
    });
  }

  async validate(req: Request, payload: JwtPayload): Promise<IRequestUser> {
    // Validation is performed in jwt-auth.guard.ts

    const locations = await this.locationService.findAll();

    const locationSet = new Set(locations.map((loc) => loc._id));
    const deprecatedLocations = new Set(locations.filter((loc) => loc.deprecated).map((loc) => loc._id));

    const roles = payload.realm_access?.roles ?? [];
    const singleKnownRole = roles.find((role) => role === req.headers['x-selected-role']);
    const isFromLocation = singleKnownRole === Role.DizMember || singleKnownRole === Role.UacMember;
    const isKnownLocation = locationSet.has(payload.MII_LOCATION);
    const isInactiveLocation = deprecatedLocations.has(payload.MII_LOCATION);

    const dataSourceKeys: string[] = [
      ...new Set(
        (payload.assignedDataSources?.split(';') ?? [])
          .map((raw) => raw.trim())
          .filter(Boolean)
          .map((token) => token.toUpperCase()),
      ),
    ];

    const assignedDataSources: PlatformIdentifier[] = (payload.assignedDataSources?.split(';') ?? [])
      .map((raw) => raw.trim()) // strip whitespace
      .filter(Boolean) // drop empty tokens
      .map((token) => token.toUpperCase()) // normalize
      .map((upper) => {
        // find matching key…
        const key = (Object.keys(PlatformIdentifier) as Array<keyof typeof PlatformIdentifier>).find(
          (k) => k.toUpperCase() === upper,
        );
        return key ? PlatformIdentifier[key] : undefined; // …and map to the enum value
      })
      .filter((val): val is PlatformIdentifier => Boolean(val)); // drop non-matches

    if (singleKnownRole === Role.FdpgMember && !assignedDataSources.includes(PlatformIdentifier.Mii)) {
      assignedDataSources.push(PlatformIdentifier.Mii);
    }

    return {
      userId: payload.sub,
      firstName: payload.given_name,
      lastName: payload.family_name,
      fullName: payload.name,
      email: payload.email,
      username: payload.preferred_username,
      roles,
      singleKnownRole,
      email_verified: payload.email_verified,
      miiLocation: payload.MII_LOCATION,
      isFromLocation,
      isKnownLocation,
      isInactiveLocation,
      assignedDataSources,
      dataSourceKeys,
    };
  }
}
