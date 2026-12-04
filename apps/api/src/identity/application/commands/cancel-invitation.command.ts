export class CancelInvitationCommand {
  constructor(
    public readonly invitationId: string,
    /** From the caller's token: the tenant the invitation must belong to. */
    public readonly organizationId: string,
    /** Who cancels: an administrator's invitation is an administrator's to cancel. */
    public readonly requestedById: string,
  ) {}
}
