/**
 * How long a token just rotated may come back without being taken for a theft:
 * a renewal whose answer never reached the client (a page left mid-way), or
 * two tabs at the same instant — settled in under two seconds. It is renewed
 * again while its successor never served (`RefreshSessionHandler`); otherwise
 * a 401. Short, since a thief who renews first goes unnoticed for as long.
 */
export const ROTATION_GRACE_MS = 10_000;

/** The most links followed from a token presented within the grace to the one still standing. */
export const MAX_GRACE_LINKS = 3;

/**
 * A single issued refresh token.
 *
 * The clear-text token never reaches this entity: only its SHA-256 hash is held
 * and stored, so a database dump cannot be replayed against the API.
 */
export class RefreshToken {
  constructor(
    public readonly id: string,
    public readonly userId: string,
    public readonly tokenHash: string,
    public readonly expiresAt: Date,
    public readonly revokedAt: Date | null,
    /** Id of the token this one was rotated into — the family audit trail. */
    public readonly replacedBy: string | null,
    public readonly userAgent: string | null,
    /**
     * The session — the chain of rotations — this token belongs to: kept on a
     * refresh and on a switch of company, new on a sign-in. The first token of
     * a chain names it.
     */
    public readonly sessionId: string,
    public readonly createdAt?: Date,
    /**
     * Replaced by a renewal made within the grace on behalf of another token
     * presented — never served by the client itself. Only along such links is
     * a token presented again followed to its standing successor.
     */
    public readonly replacedInGrace: boolean = false,
  ) {}

  static issue(props: {
    id: string;
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    userAgent?: string | null;
    revokedAt?: Date | null;
    replacedBy?: string | null;
    /** Omitted: a new session, named after this first token. */
    sessionId?: string;
    createdAt?: Date;
    replacedInGrace?: boolean;
  }): RefreshToken {
    return new RefreshToken(
      props.id,
      props.userId,
      props.tokenHash,
      props.expiresAt,
      props.revokedAt ?? null,
      props.replacedBy ?? null,
      props.userAgent ?? null,
      props.sessionId ?? props.id,
      props.createdAt,
      props.replacedInGrace ?? false,
    );
  }

  isRevoked(): boolean {
    return this.revokedAt !== null;
  }

  isExpired(now: Date = new Date()): boolean {
    return this.expiresAt.getTime() <= now.getTime();
  }

  /**
   * Presented again after it was rotated into another — and not just now: the
   * mark of a theft (one of two holders moved on), or of an answer that never
   * arrived; `endReplayedSession` tells them apart. A token revoked without a
   * successor (signed out, « Mes appareils », a new password, an account
   * disabled) is no such mark: it is merely over.
   */
  isReplayed(now: Date = new Date()): boolean {
    return (
      this.revokedAt !== null &&
      this.replacedBy !== null &&
      now.getTime() - this.revokedAt.getTime() >= ROTATION_GRACE_MS
    );
  }

  /** Usable exactly once, before expiry, while not revoked. */
  isUsable(now: Date = new Date()): boolean {
    return !this.isRevoked() && !this.isExpired(now);
  }

  revoke(replacedBy: string | null = null, at: Date = new Date(), inGrace = false): RefreshToken {
    return new RefreshToken(
      this.id,
      this.userId,
      this.tokenHash,
      this.expiresAt,
      this.revokedAt ?? at,
      replacedBy ?? this.replacedBy,
      this.userAgent,
      this.sessionId,
      this.createdAt,
      this.revokedAt ? this.replacedInGrace : replacedBy !== null && inGrace,
    );
  }
}
