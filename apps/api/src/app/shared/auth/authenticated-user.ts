import { ExternalRole, IAccessGrant, UserRole } from '@chantia/shared';

/**
 * The caller, resolved from a verified access token.
 *
 * This is the *whole* contract between the business API and the identity
 * context: no database join, no repository call. Everything a business handler
 * needs about the caller travels inside the signed token.
 */
export interface AuthenticatedUser {
  id: string;
  /** Tenant the caller belongs to — the isolation key for every business query. */
  organizationId: string;
  role: UserRole;
  email: string;
  /** The session the access token was issued in; absent from tokens older than sessions. */
  sessionId?: string;
  /**
   * What the caller may do, and on which worksites — loaded by the permissions
   * guard on every authenticated request. Empty until then.
   */
  grant: IAccessGrant;
  /**
   * An outside party — client, engineer, inspector, laboratory. Read with the
   * grant, from the account's standing; false until then.
   */
  external: boolean;
  /** Which outside party; null for staff. Read with the grant. */
  externalRole: ExternalRole | null;
}

/** Request property under which the guard stashes the resolved caller. */
export const AUTH_USER_KEY = 'authUser';

/** Shape of an incoming request once the guard has run. */
export interface RequestWithUser {
  headers: Record<string, string | string[] | undefined>;
  [AUTH_USER_KEY]?: AuthenticatedUser;
}
