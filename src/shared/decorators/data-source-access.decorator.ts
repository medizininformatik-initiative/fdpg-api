import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import { DataSourceAccessGuard, DATA_SOURCE_ACCESS_ROLES_KEY } from 'src/modules/auth/guards/data-source-access.guard';
import { Role } from '../enums/role.enum';
import { Auth } from './auth.decorator';

/**
 * Protects a route that works on a configured data source: `Auth` for the given roles, then
 * `DataSourceAccessGuard` (selected role, MII refused, key in `assignedDataSources`).
 */
export function DataSourceAccess(...roles: Role[]) {
  return applyDecorators(
    Auth(...roles),
    SetMetadata(DATA_SOURCE_ACCESS_ROLES_KEY, roles),
    UseGuards(DataSourceAccessGuard),
  );
}
