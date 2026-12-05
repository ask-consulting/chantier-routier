export class ResetInvitationCodeTriesCommand {
  constructor(
    public readonly invitationId: string,
    public readonly organizationId: string,
    public readonly requestedById: string,
  ) {}
}
