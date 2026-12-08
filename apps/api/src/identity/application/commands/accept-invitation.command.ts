export class AcceptInvitationCommand {
  constructor(
    public readonly token: string,
    /** The code sent to the invited address (#126). */
    public readonly code: string,
    public readonly password: string,
    public readonly userAgent: string | null,
    /** The name the person confirmed or corrected (#132); what is left out stays the invitation's. */
    public readonly name: { firstName?: string; lastName?: string } = {},
  ) {}
}
