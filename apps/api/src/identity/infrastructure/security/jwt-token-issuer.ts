import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { IAccessTokenClaims } from '@chantia/shared';
import { IdentityConfig } from '../../config/identity.config';
import {
  AttemptedRotation,
  IssuedAccessToken,
  IssuedOpaqueToken,
  TokenIssuerPort,
} from '../../domain/ports/token-issuer.port';

/** 48 bytes of entropy — far beyond guessing range, still a short URL-safe string. */
const REFRESH_TOKEN_BYTES = 48;

/**
 * Mints the two halves of a session.
 *
 * Access token: a signed JWT. It carries the tenant and the role, so the
 * business API can authorize without ever querying the identity tables.
 *
 * Refresh token: an opaque random string, *not* a JWT. Nothing is encoded in it,
 * so it can only be validated against the database — which is precisely what
 * makes revocation and rotation possible. Only its SHA-256 is stored: a database
 * leak yields nothing replayable. Plain SHA-256 (no salt, no stretching) is
 * enough here and deliberately fast — unlike a password, the input already has
 * 384 bits of entropy, so there is nothing to brute-force. One made for an
 * attempt is an HMAC instead, under a key of its own derived from the
 * access-token secret: worked out again, never kept.
 */
@Injectable()
export class JwtTokenIssuer implements TokenIssuerPort {
  private readonly config: IdentityConfig;
  private readonly rotationKey: Buffer;

  constructor(
    private readonly jwtService: JwtService,
    configService: ConfigService,
  ) {
    this.config = configService.getOrThrow<IdentityConfig>('identity');
    this.rotationKey = Buffer.from(hkdfSync('sha256', this.config.accessTokenSecret, Buffer.alloc(0), 'chantia/refresh-successor/v1', 32));
  }

  async issueAccessToken(claims: IAccessTokenClaims): Promise<IssuedAccessToken> {
    const token = await this.jwtService.signAsync(claims, {
      secret: this.config.accessTokenSecret,
      issuer: this.config.issuer,
      expiresIn: this.config.accessTokenTtl,
      algorithm: 'HS256',
    });

    return { token, expiresIn: this.config.accessTokenTtl };
  }

  issueRefreshToken(rotation?: AttemptedRotation): IssuedOpaqueToken {
    return this.issueOpaque(this.config.refreshTokenTtl, rotation && this.tokenFor(rotation));
  }

  tokenFor({ kind, presented, id, sessionId, userId, attempt }: AttemptedRotation): string {
    // A JSON list: no two rotations are written alike.
    return createHmac('sha256', this.rotationKey).update(JSON.stringify([1, kind, presented, id, sessionId, userId, attempt])).digest('base64url');
  }

  issueInvitationToken(): IssuedOpaqueToken {
    return this.issueOpaque(this.config.invitationTtl);
  }

  hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private issueOpaque(ttlSeconds: number, token = randomBytes(REFRESH_TOKEN_BYTES).toString('base64url')): IssuedOpaqueToken {
    return {
      token,
      tokenHash: this.hashToken(token),
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
    };
  }
}
