import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformIdentifier } from 'src/modules/admin/enums/platform-identifier.enum';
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
 * - When the route has a `:key` parameter, MII is refused for every role, because MII is not configured
 *   in FDPG, and any other key must be in the account's `assignedDataSources`.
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

    const key = typeof rawKey === 'string' ? rawKey.trim().toUpperCase() : '';
    if (!key) {
      throw new ForbiddenException('No data source key given');
    }

    if (key === PlatformIdentifier.Mii) {
      throw new ForbiddenException('MII is not configured in FDPG');
    }

    if (!(user.dataSourceKeys ?? []).includes(key)) {
      throw new ForbiddenException(`Data source ${key} is not assigned to this account`);
    }

    return true;
  }
}
