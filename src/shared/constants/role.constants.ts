import { Role } from '../enums/role.enum';

/**
 * Every role that works on applications: all roles except DataSourceAdmin.
 *
 * Routes that were open to every role before DataSourceAdmin existed use this list, so the new role
 * does not reach them by being added to the enum.
 */
export const APPLICATION_ROLES: Role[] = Object.values(Role).filter((role) => role !== Role.DataSourceAdmin);
