/** Trades a valid refresh token for a new session, rotating the token. */
export class RefreshSessionCommand {
  constructor(
    public readonly refreshToken: string,
    public readonly userAgent: string | null,
    /** The client's attempt (`SESSION_ATTEMPT_HEADER`), well formed; null without one. */
    public readonly attempt: string | null = null,
  ) {}
}
