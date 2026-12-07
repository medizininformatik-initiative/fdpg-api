import { PlatformIdentifier } from '../../modules/admin/enums/platform-identifier.enum';
import { Role } from '../enums/role.enum';

export interface IRequestUser {
  userId: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  username: string;
  email_verified: boolean;
  roles: Role[];

  /** Just one role that is relevant for the domain (not including the admin) */
  singleKnownRole?: Role;

  miiLocation?: string;

  /** If UAC OR DIZ Member */
  isFromLocation: boolean;

  /** If the location is present and known (MII Location) */
  isKnownLocation: boolean;

  /** If the location is currently set to inactive*/
  isInactiveLocation: boolean;

  assignedDataSources: PlatformIdentifier[];

  /**
   * Every key in the token's `assignedDataSources`, trimmed and upper case, including keys that are not a
   * `PlatformIdentifier` (for example GEMTEX). Set by the JWT strategy on every request. Used by the access
   * rule for configured data sources; `assignedDataSources` keeps its MII and DIFE meaning.
   */
  dataSourceKeys?: string[];
}

export type FdpgRequest = Request & { user: IRequestUser };
