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
  /** How many people hold it. */
  userCount: number;
}

export interface ISaveAccessProfile {
  name: string;
  description?: string | null;
  permissions: Permission[];
}

/** One profile held on every worksite, or on these. */
export interface IUserAccess {
  profileId: string;
  allWorksites: boolean;
  worksiteIds: string[];
}

/** Everybody's accesses — for the list of users. */
export interface IUserAccesses {
  userId: string;
  accesses: IUserAccess[];
}

/** The accesses a person holds: the list sent replaces theirs. */
export interface ISetUserAccesses {
  accesses: IUserAccess[];
}
