/** Ends the session a refresh token belongs to — the token is the credential. */
export class EndSessionCommand {
  constructor(public readonly refreshToken: string) {}
}
