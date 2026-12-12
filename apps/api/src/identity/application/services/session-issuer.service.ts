import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DEFAULT_CURRENCY } from '@chantia/shared';
import { RefreshToken } from '../../domain/entities/refresh-token.entity';
import { User } from '../../domain/entities/user.entity';
import {
  ORGANIZATION_REPOSITORY_PORT,
  OrganizationRepositoryPort,
} from '../../domain/ports/organization-repository.port';
import {
  REFRESH_TOKEN_REPOSITORY_PORT,
  RefreshTokenRepositoryPort,
} from '../../domain/ports/refresh-token-repository.port';
import { TOKEN_ISSUER_PORT, TokenIssuerPort } from '../../domain/ports/token-issuer.port';

/** What register, login and refresh all return. */
export interface IssuedSession {
  user: User;
  accessToken: string;
  /** Clear-text refresh token — handed to the client, never stored as-is. */
  refreshToken: string;
  /** Access-token lifetime in seconds. */
  expiresIn: number;
  /** The organization's currency: what gives its amounts their meaning. */
  currency: string;
}

/**
 * The one place a session comes into existence.
 *
 * Register, login and refresh differ entirely in *how they authenticate* and not
 * at all in *what they hand back*; keeping the minting here means the token
 * lifetime, the claim set and the rotation bookkeeping have a single definition
 * instead of three copies drifting apart.
 */
@Injectable()
export class SessionIssuer {
  constructor(
    @Inject(TOKEN_ISSUER_PORT)
    private readonly tokenIssuer: TokenIssuerPort,
    @Inject(REFRESH_TOKEN_REPOSITORY_PORT)
    private readonly refreshTokens: RefreshTokenRepositoryPort,
    @Inject(ORGANIZATION_REPOSITORY_PORT)
    private readonly organizations: OrganizationRepositoryPort,
  ) {}

  async issueFor(
    user: User,
    options: {
      userAgent?: string | null;
      /** The token being rotated out, on a refresh. Revoked once the new one exists. */
      rotating?: RefreshToken;
      /**
       * The session being switched away from (PR 2b): revoked in the same
       * transaction as the new one is stored — never two live, never none.
       */
      replacing?: RefreshToken;
      /** `rotating` is replaced on behalf of another token presented within the grace. */
      inGrace?: boolean;
      /** The client's attempt, with the clear-text token it presented: the new token can then be given again (`answerAgain`). */
      attempted?: { presented: string; attempt: string };
    } = {},
  ): Promise<IssuedSession> {
    // One device, one session: a refresh and a switch carry it on, a sign-in
    // starts one — named after its first token.
    const id = randomUUID();
    const sessionId = (options.rotating ?? options.replacing)?.sessionId ?? id;
    const refreshToken = this.tokenIssuer.issueRefreshToken(
      options.attempted && { kind: options.replacing ? 'switch' : 'refresh', ...options.attempted, id, sessionId, userId: user.id },
    );
    const next = RefreshToken.issue({
      id,
      sessionId,
      userId: user.id,
      tokenHash: refreshToken.tokenHash,
      expiresAt: refreshToken.expiresAt,
      userAgent: options.userAgent ?? null,
    });
    // A rotation and a switch alike: the new token stored and the old one
    // revoked together, the old one only if it still stands at that instant.
    // A session revoked meanwhile (« Mes appareils », a sign-out) is not
    // carried on by a refresh that was already under way.
    const previous = options.replacing ?? options.rotating;
    // Written every time, `false` but for a renewal within the grace: never left to a default.
    await (previous ? this.refreshTokens.replace(previous, next, options.rotating !== undefined && options.inGrace === true) : this.refreshTokens.save(next));

    return this.handOut(user, sessionId, refreshToken.token);
  }

  /** What the client receives, its access token signed now from the account as it is now. Nothing is written. */
  async handOut(user: User, sessionId: string, refreshToken: string): Promise<IssuedSession> {
    const accessToken = await this.tokenIssuer.issueAccessToken({
      sub: user.id,
      org: user.organizationId,
      role: user.role,
      email: user.email,
      sid: sessionId,
    });
    const organization = await this.organizations.findById(user.organizationId);

    return {
      user,
      currency: organization?.currency ?? DEFAULT_CURRENCY,
      accessToken: accessToken.token,
      refreshToken,
      expiresIn: accessToken.expiresIn,
    };
  }
}
