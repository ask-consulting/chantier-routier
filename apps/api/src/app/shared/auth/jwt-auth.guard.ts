import { CanActivate, ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IAccessTokenClaims } from '@chantia/shared';
import { AuthConfig } from '@config/auth.config';
import { TenantContext } from '../tenant/tenant-context';
import { ACCESS_GRANTS, AccessGrants } from './access-grants.port';
import { AUTH_USER_KEY, RequestWithUser } from './authenticated-user';
import { IS_PUBLIC_KEY } from './public.decorator';
import { SESSION_LIVENESS, SessionLiveness } from './session-liveness.port';

/**
 * Verifies the bearer access token and resolves the caller — on every route
 * that is not `@Public()`, whatever else guards it.
 *
 * The token alone would keep a deactivated account in for its whole lifetime
 * (5 minutes). So the account's standing is read too, through the
 * `ACCESS_GRANTS` port declared in this folder — not from identity's tables —
 * from the same few-second cache as its permissions, which a deactivation
 * clears at once. An inactive or vanished account gets a 401, like an expired
 * token: the client signs it out, and its refresh tokens are revoked already.
 *
 * The cache lives in this process. With one API instance that is exact; with
 * several, `changed()` clears only the instance that made the change, and the
 * others catch up within the cache's 30 seconds — the day there are several,
 * the clearing has to travel between them.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly authConfig: AuthConfig;

  constructor(
    private readonly reflector: Reflector,
    private readonly jwtService: JwtService,
    private readonly tenantContext: TenantContext,
    @Inject(ACCESS_GRANTS) private readonly grants: AccessGrants,
    configService: ConfigService,
    @Inject(SESSION_LIVENESS) private readonly sessions: SessionLiveness,
  ) {
    this.authConfig = configService.getOrThrow<AuthConfig>('auth');
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const token = extractBearerToken(request.headers.authorization);
    if (!token) {
      throw new UnauthorizedException('Missing bearer access token');
    }

    let claims: IAccessTokenClaims;
    try {
      claims = await this.jwtService.verifyAsync<IAccessTokenClaims>(token, {
        secret: this.authConfig.accessTokenSecret,
        issuer: this.authConfig.issuer,
      });
    } catch {
      // Deliberately opaque: distinguishing "expired" from "malformed" only
      // helps an attacker probe the signing setup.
      throw new UnauthorizedException('Invalid or expired access token');
    }

    // Publishes the tenant for the rest of the request, so the Prisma extension
    // can scope every query without each handler passing it down — the lookup
    // below included. `@Public()` routes return before this point and stay
    // deliberately un-scoped.
    this.tenantContext.set(claims.org);

    // The session it was issued in, ended since: its tokens end with it — read
    // fresh, every time, so that « disconnect this device » means now. A token
    // issued before sessions were named carries none: it runs out on its own,
    // within the access token's few minutes, and nobody is cut off by the
    // deployment.
    if (claims.sid !== undefined && !(typeof claims.sid === 'string' && (await this.sessions.isLive(claims.sid)))) {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    const standing = await this.grants.standingOf(claims.sub);
    if (!standing.active) {
      throw new UnauthorizedException('Account disabled');
    }

    request[AUTH_USER_KEY] = {
      id: claims.sub,
      organizationId: claims.org,
      ...(claims.sid ? { sessionId: claims.sid } : {}),
      role: claims.role,
      email: claims.email,
      grant: standing.grant,
      external: standing.external,
      externalRole: standing.externalRole,
    };
    return true;
  }
}

function extractBearerToken(header: string | string[] | undefined): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) {
    return null;
  }
  const [scheme, token] = value.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}
