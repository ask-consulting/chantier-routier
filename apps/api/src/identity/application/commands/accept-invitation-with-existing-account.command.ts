export class AcceptInvitationWithExistingAccountCommand {
  constructor(
    public readonly token: string,
    public readonly email: string,
    public readonly password: string,
    public readonly userAgent: string | null,
  ) {}
}
