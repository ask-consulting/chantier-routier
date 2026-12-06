export class GetMySessionsQuery {
  constructor(
    public readonly accountId: string,
    /** The session of the request; absent from an access token older than sessions. */
    public readonly currentSessionId: string | undefined,
  ) {}
}
