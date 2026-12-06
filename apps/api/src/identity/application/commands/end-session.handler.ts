import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import {
  REFRESH_TOKEN_REPOSITORY_PORT,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token-repository.port';
import { TOKEN_ISSUER_PORT, TokenIssuerPort } from '../../domain/ports/token-issuer.port';
import { EndSessionCommand } from './end-session.command';

/**
 * Ends the session a refresh token belongs to, whole: every token of its chain
 * and its access tokens with it.
 *
 * Holding the refresh token is the credential, as for a renewal: whoever can
 * renew the session can end it. No access token is asked, so signing out never
 * depends on one still being valid.
 *
 * Always succeeds, and the same way: an unknown, expired or already ended
 * token leaves nothing to end, and saying which it was would tell anyone
 * about the token store.
 */
@CommandHandler(EndSessionCommand)
export class EndSessionHandler implements ICommandHandler<EndSessionCommand> {
  constructor(
    @Inject(REFRESH_TOKEN_REPOSITORY_PORT)
    private readonly refreshTokens: RefreshTokenRepositoryPort,
    @Inject(TOKEN_ISSUER_PORT)
    private readonly tokenIssuer: TokenIssuerPort,
  ) {}

  async execute(command: EndSessionCommand): Promise<void> {
    const stored = await this.refreshTokens.findByTokenHash(this.tokenIssuer.hashToken(command.refreshToken));
    if (stored) {
      await this.refreshTokens.revokeSession(stored.sessionId);
    }
  }
}
