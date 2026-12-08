import { RefreshToken } from '../entities/refresh-token.entity';

export interface RefreshTokenRepositoryPort {
  findByTokenHash(tokenHash: string): Promise<RefreshToken | null>;
  /** The token a rotation went to — its successor, by the id it keeps. */
  findById(id: string): Promise<RefreshToken | null>;
  save(token: RefreshToken): Promise<RefreshToken>;
  /**
   * The new token stored and the old one revoked (pointing at it) together, or
   * neither: a switch of account never leaves two live sessions, nor none.
   * `inGrace`: replaced on behalf of another token presented within the grace;
   * written in the same step, `false` for a rotation or a switch.
   */
  replace(old: RefreshToken, next: RefreshToken, inGrace?: boolean): Promise<RefreshToken>;
  /**
   * Revokes every live token of a user. Used on logout-everywhere, on password
   * change, and on refresh-token reuse detection. Repeated while one still
   * stands: a renewal committed meanwhile is revoked too.
   */
  revokeAllForUser(userId: string, at?: Date): Promise<void>;
  /**
   * Ends a session — every token of its chain still standing, without a
   * successor (a sign-out is not a rotation). Repeated while one still stands:
   * a refresh committed meanwhile is ended too.
   */
  revokeSession(sessionId: string): Promise<void>;
  /**
   * Housekeeping: drops rows that can no longer be used, as of now. No date
   * is taken: a caller passing one ahead of time could sweep what still counts.
   */
  deleteExpired(): Promise<number>;
}

export const REFRESH_TOKEN_REPOSITORY_PORT = Symbol('RefreshTokenRepositoryPort');
