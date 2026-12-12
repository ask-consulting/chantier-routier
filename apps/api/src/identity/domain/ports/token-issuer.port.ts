import { IAccessTokenClaims } from '@chantia/shared';

export interface IssuedAccessToken {
  token: string;
  /** Lifetime in seconds, for the client to schedule its refresh. */
  expiresIn: number;
}

/**
 * An opaque secret handed to a client once, kept only as a hash.
 *
 * Used for refresh tokens and for invitations: same threat model — a string
 * that travels, must be revocable, and must be worthless in a database dump.
 */
export interface IssuedOpaqueToken {
  /** Opaque secret handed to the client. Never persisted. */
  token: string;
  /** SHA-256 of `token` — this is what the database stores. */
  tokenHash: string;
  expiresAt: Date;
}

/** A token replacing another, at the request of a client that sent an attempt (`SESSION_ATTEMPT_HEADER`). */
export interface AttemptedRotation {
  kind: 'refresh' | 'switch';
  /** The clear-text token presented. */
  presented: string;
  /** The new token's id, drawn by the server. */
  id: string;
  sessionId: string;
  /** The account the new token is for. */
  userId: string;
  attempt: string;
}

export interface TokenIssuerPort {
  issueAccessToken(claims: IAccessTokenClaims): Promise<IssuedAccessToken>;
  /** Mints an opaque refresh token together with its hash: random, or `tokenFor` this rotation. */
  issueRefreshToken(rotation?: AttemptedRotation): IssuedOpaqueToken;
  /** The clear-text token of a rotation, worked out again from what it was made of. */
  tokenFor(rotation: AttemptedRotation): string;
  /** Mints an invitation token. Longer-lived: it travels by hand, not by client. */
  issueInvitationToken(): IssuedOpaqueToken;
  /** Hashes a caller-supplied opaque token so it can be looked up. */
  hashToken(token: string): string;
}

export const TOKEN_ISSUER_PORT = Symbol('TokenIssuerPort');
