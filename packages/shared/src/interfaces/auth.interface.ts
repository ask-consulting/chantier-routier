import { ExternalRole } from '../access/external-access';
import { UserRole } from '../enums/user.enums';
import { IUser } from './user.interface';

/** Sign-up payload — creates an organization together with its first admin user. */
export interface IRegisterRequest {
  organizationName: string;
  email: string;
  password: string;
  firstName: string;
  lastName: string;
}

export interface ILoginRequest {
  email: string;
  password: string;
}

export interface IRefreshRequest {
  refreshToken: string;
}

/**
 * `POST /auth/logout/session` — ends the session of this refresh token, with
 * no access token needed. Always 204, whatever the token: known, unknown,
 * already ended. `POST /auth/logout` (signed in) keeps ending all of them when
 * it is sent no token.
 */
export interface IEndSessionRequest {
  refreshToken: string;
}

export interface IAuthTokens {
  /** Short-lived JWT carrying the tenant + role claims. */
  accessToken: string;
  /** Opaque, single-use token rotated on every refresh. */
  refreshToken: string;
  /** Access-token lifetime in seconds. */
  expiresIn: number;
  tokenType: 'Bearer';
}

/** Response of register / login / refresh: tokens plus the authenticated profile. */
export interface IAuthSession extends IAuthTokens {
  /** The organization's currency: what gives its amounts their meaning. */
  currency: string;
  user: IUser;
}

/** Claims encoded in the access token. Kept short — they travel on every request. */
export interface IAccessTokenClaims {
  /** User id. */
  sub: string;
  /** Organization (tenant) id. */
  org: string;
  role: UserRole;
  email: string;
  /**
   * The session (chain of refresh tokens) this token was issued in: an opaque
   * id. Revoked, the session's access tokens stop at once. Absent from tokens
   * issued before it existed — they run out on their own.
   */
  sid?: string;
}

/**
 * What an admin gets back after inviting somebody.
 *
 * The URL is returned rather than sent: delivery belongs to a notification
 * module that does not exist yet. Until it does, the admin copies the link and
 * passes it on by whatever channel suits — which is also why the API must not
 * assume email.
 */
export interface IInvitation {
  user: IUser;
  /** Path to hand over, e.g. `/invitation/aB3x…`. Shown once and never stored. */
  invitationPath: string;
  expiresAt: string;
}

/** What the invitation page shows before asking for a password. */
export interface IInvitationPreview {
  firstName: string;
  lastName: string;
  email: string;
  organizationName: string;
  // Never whether the person already signs in elsewhere: the inviting company
  // holds this link too (« copy the link »). The page offers both ways.
}

/**
 * Accepting an invitation with the password the person already has (PR 2b).
 * The email is the invitation's, sent back: the attempts are counted against
 * it, as a sign-in's are — and any other address is refused before a password
 * is looked at.
 */
export interface IAcceptInvitationWithExistingAccount {
  token: string;
  /** The code sent to the invited address (#126). */
  code: string;
  email: string;
  password: string;
}

/** Payload for accepting an invitation: the token plus a chosen password. */
export interface IAcceptInvitation {
  token: string;
  /** The code sent to the invited address (#126): the link alone does not accept. */
  code: string;
  password: string;
  /**
   * The name as the person confirms or corrects it (#132): theirs from now on,
   * whatever company. Left out, they take the name they were invited under.
   */
  firstName?: string;
  lastName?: string;
}

/** One of the caller's accounts they may switch to (PR 2b): their own, in a company. */
export interface IAccountChoice {
  accountId: string;
  organizationId: string;
  organizationName: string;
  role: UserRole;
  externalRole: ExternalRole | null;
  /** The account this session is on. */
  current: boolean;
}

/** Switching the session to another of the caller's accounts. */
export interface ISwitchAccount {
  accountId: string;
  /** The session's refresh token: revoked as the new session is made. */
  refreshToken: string;
}
