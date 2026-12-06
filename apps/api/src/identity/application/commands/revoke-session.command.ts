export class RevokeSessionCommand {
  constructor(
    public readonly accountId: string,
    public readonly sessionId: string,
  ) {}
}

export class RevokeOtherSessionsCommand {
  constructor(
    public readonly accountId: string,
    /** The session asking: kept. None (a token older than sessions): refused. */
    public readonly currentSessionId: string | undefined,
  ) {}
}
