import type { Permission } from '../enums/permission.enums';
import type { UserRole } from '../enums/user.enums';

/** A named set of permissions, given to people on a scope of worksites. */
export interface IAccessProfile {
  id: string;
  name: string;
  description: string | null;
  permissions: Permission[];
  /** The administrator's: every permission, locked. */
  isAdmin: boolean;
  /** The former role it was made from, for a base profile; null for one the company created. */
  baseKey: UserRole | null;
}
