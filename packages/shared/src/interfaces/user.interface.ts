import type { IUserAccess } from './access.interface';
import { Locale } from '../enums/locale.enums';
import { UserRole } from '../enums/user.enums';
import type { ExternalRole, UserKind } from '../access/external-access';

/**
 * Transport representation of a user account (API response, web/mobile cache).
 * Never carries the password hash.
 */
export interface IUser {
  id: string;
  organizationId: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  /** Staff, or an outside party invited on some worksites (docs/02 §3.17). */
  kind: UserKind;
  /** Set exactly when `kind` is external. */
  externalRole: ExternalRole | null;
  active: boolean;
  /** Link to the HR worker record, when this account belongs to a field worker. */
  workerId: string | null;
  /** Interface language. Chosen by the user, not by the browser. */
  locale: Locale;
  /** False until the invitation has been accepted and a password set. */
  hasPassword: boolean;
  lastLoginAt: string | null;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Payload for an admin inviting somebody into their organization.
 *
 * No password: the account is created without one, and the invitee sets their
 * own through the invitation link. An admin never knows their team's passwords.
 */
export interface ICreateUser {
  email: string;
  firstName: string;
  lastName: string;
  role?: UserRole;
  workerId?: string | null;
  locale?: Locale;
  /**
   * What the person will be able to do, and where. Absent: the base profile of
   * `role`. Present: these accesses, in place of it.
   */
  accesses?: IUserAccess[];
  /**
   * Makes the account an outside party's: then `accesses` is required, on
   * named worksites, within `EXTERNAL_PERMISSIONS`; `role` and `workerId` are
   * not taken.
   */
  externalRole?: ExternalRole;
}

/** Payload to update an account. Email is immutable (it is the login identifier). */
export interface IUpdateUser {
  firstName?: string;
  lastName?: string;
  role?: UserRole;
  active?: boolean;
  workerId?: string | null;
  /**
   * The `updatedAt` the change was made on: changed since by someone else, the
   * change is refused (409 `form.errors.stale`) rather than written over theirs.
   */
  expectedUpdatedAt?: string;
}

/** Payload for a user changing their own interface language. */
export interface IUpdatePreferences {
  locale: Locale;
}

/** Payload for a user changing their own password. */
export interface IChangePassword {
  currentPassword: string;
  newPassword: string;
}

/**
 * `POST /auth/change-password` refusals that are the form's, not the session's.
 *
 * A wrong current password is a **400** on the field `currentPassword` with
 * this code — never a 401: a 401 on this route means the session itself is
 * over (revoked, expired, the account gone), and the client ends it. A new
 * password the policy refuses is a 400 on `password`, one
 * `form.errors.password.<rule>` per rule broken.
 */
export const CHANGE_PASSWORD_ERRORS = {
  /** 400, field `currentPassword`: the current password does not match. */
  currentPasswordWrong: 'form.errors.currentPasswordWrong',
} as const;
