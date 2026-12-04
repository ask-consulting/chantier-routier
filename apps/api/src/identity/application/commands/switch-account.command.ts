export class SwitchAccountCommand {
  constructor(
    public readonly accountId: string,
    public readonly targetAccountId: string,
    public readonly refreshToken: string,
    public readonly userAgent: string | null,
  ) {}
}
