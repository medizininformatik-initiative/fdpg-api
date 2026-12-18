import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { normalizeDataSourceKey, RESERVED_DATA_SOURCE_KEYS } from 'src/shared/constants/data-source-key.constants';
import { Role } from 'src/shared/enums/role.enum';
import { IRequestUser } from 'src/shared/types/request-user.interface';

export const DATA_SOURCE_ACCESS_ROLES_KEY = 'dataSourceAccessRoles';

/** The route parameter that carries the data source's key. */
export const DATA_SOURCE_KEY_PARAM = 'key';

/**
 * Access rule for configured data sources (FA-36).
 *
 * - The role selected for the request must be one of the roles the route names. The account's other
 *   roles do not count.
 * - When the route has a `:key` parameter, the key of the built-in MII is refused for every role,
 *   because no configured data source can hold it, and any other key must be in the account's
 *   `assignedDataSources`, except for Admin and the FDPG office, which hold no keys.
 *
 * The keys are read from the access token on every request, so a change in Keycloak applies at the
 * next login and needs no data in FDPG.
 */
@Injectable()
export class DataSourceAccessGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const allowedRoles =
      this.reflector.getAllAndOverride<Role[]>(DATA_SOURCE_ACCESS_ROLES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    const request = context.switchToHttp().getRequest();
    const user: IRequestUser | undefined = request.user;

    if (!user?.singleKnownRole || !allowedRoles.includes(user.singleKnownRole)) {
      throw new ForbiddenException(`Data source configuration requires the selected role ${allowedRoles.join(' or ')}`);
    }

    const rawKey: unknown = request.params?.[DATA_SOURCE_KEY_PARAM];
    if (rawKey === undefined) {
      return true;
    }

    const key = normalizeDataSourceKey(rawKey);
    if (!key) {
      throw new ForbiddenException('No data source key given');
    }

    if (RESERVED_DATA_SOURCE_KEYS.includes(key)) {
      throw new ForbiddenException(`${key} is built into FDPG and is not configured here`);
    }

    // Admin works on every configured data source (TMF, 4 December 2026) and holds no keys. The FDPG office sees
    // every data source as well (FA-11, FA-12); it reaches only the routes that name it, which read (FDPG-17).
    if (user.singleKnownRole === Role.Admin || user.singleKnownRole === Role.FdpgMember) {
      return true;
    }

    if (!(user.dataSourceKeys ?? []).includes(key)) {
      throw new ForbiddenException(`Data source ${key} is not assigned to this account`);
    }

    return true;
  }
}
