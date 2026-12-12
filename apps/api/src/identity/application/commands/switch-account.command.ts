export class SwitchAccountCommand {
  constructor(
    public readonly accountId: string,
    public readonly targetAccountId: string,
    public readonly refreshToken: string,
    public readonly userAgent: string | null,
    /** The client's attempt (`SESSION_ATTEMPT_HEADER`), well formed; null without one. */
    public readonly attempt: string | null = null,
  ) {}
}
