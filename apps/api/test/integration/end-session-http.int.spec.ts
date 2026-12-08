import { randomUUID } from 'node:crypto';
import { ValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { ACCESS_GRANTS, JwtAuthGuard, SESSION_LIVENESS } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { ThrottlingModule } from '../../src/app/shared/throttling';
import { EndSessionHandler } from '../../src/identity/application/commands/end-session.handler';
import { RefreshSessionHandler } from '../../src/identity/application/commands/refresh-session.handler';
import { GetMySessionsHandler } from '../../src/identity/application/queries/get-my-sessions.handler';
import { SessionIssuer } from '../../src/identity/application/services/session-issuer.service';
import { RefreshToken } from '../../src/identity/domain/entities/refresh-token.entity';
import { ORGANIZATION_REPOSITORY_PORT } from '../../src/identity/domain/ports/organization-repository.port';
import { REFRESH_TOKEN_REPOSITORY_PORT } from '../../src/identity/domain/ports/refresh-token-repository.port';
import { SESSIONS_PORT } from '../../src/identity/domain/ports/sessions.port';
import { TOKEN_ISSUER_PORT } from '../../src/identity/domain/ports/token-issuer.port';
import { USER_REPOSITORY_PORT } from '../../src/identity/domain/ports/user-repository.port';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { RefreshTokenRepository } from '../../src/identity/infrastructure/repositories/refresh-token.repository';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { SessionsRepository } from '../../src/identity/infrastructure/sessions/sessions.repository';
import { AuthController } from '../../src/identity/presentation/controllers/auth.controller';
import { harness } from './harness';

const SECRET = 'test-only-secret-for-the-end-session-spec-7c2e';
const ISSUER = 'chantia-identity';
const IP_LIMIT = 20;

/**
 * Signing out with the refresh token alone: no access token is needed, the
 * session ends whole, and the answer is the same whatever the token.
 */
describe('POST /auth/logout/session — signing out with the refresh token', () => {
  const h = harness();
  const identity = new IdentityPrismaService(h.prisma, h.tenant);
  const tokens = new RefreshTokenRepository(identity);
  const liveness = new PrismaSessionLiveness(identity);
  const jwt = new JwtService();
  let app: NestFastifyApplication;

  /** Clear tokens equal to their hash, so a test can present what it saved. */
  const issuer = {
    hashToken: (clear: string) => clear,
    issueAccessToken: async () => ({ token: 'access', expiresIn: 300 }),
    issueRefreshToken: () => {
      const token = `r-${randomUUID()}`;
      return { token, tokenHash: token, expiresAt: new Date(Date.now() + 3_600_000) };
    },
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              auth: { accessTokenSecret: SECRET, issuer: ISSUER },
              throttling: {
                ipLimit: IP_LIMIT,
                ipTtl: 60,
                identityLimit: 100,
                identityTtl: 60,
                invitationLimit: 100,
                invitationTtl: 60,
                blockDuration: 60,
                trustedProxyHops: 0,
                bffSecrets: [],
              },
            }),
          ],
        }),
        JwtModule.register({}),
        CqrsModule,
        ThrottlingModule,
      ],
      controllers: [AuthController],
      providers: [
        { provide: TenantContext, useValue: h.tenant },
        { provide: ACCESS_GRANTS, useValue: h.access },
        { provide: SESSION_LIVENESS, useValue: liveness },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: REFRESH_TOKEN_REPOSITORY_PORT, useValue: tokens },
        { provide: SESSIONS_PORT, useValue: new SessionsRepository(identity) },
        { provide: USER_REPOSITORY_PORT, useValue: h.users },
        { provide: TOKEN_ISSUER_PORT, useValue: issuer },
        { provide: ORGANIZATION_REPOSITORY_PORT, useValue: { findById: async () => null } },
        SessionIssuer,
        EndSessionHandler,
        RefreshSessionHandler,
        GetMySessionsHandler,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalFilters(new DomainExceptionFilter());
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  /** A session opened by a sign-in: its first token, live. */
  const signedIn = (userId: string) =>
    tokens.save(
      RefreshToken.issue({ id: randomUUID(), userId, tokenHash: `t-${randomUUID()}`, expiresAt: new Date(Date.now() + 3_600_000), userAgent: null }),
    );
  const endSession = (payload: object) => app.inject({ method: 'POST', url: '/auth/logout/session', payload });
  const refresh = (refreshToken: string) => app.inject({ method: 'POST', url: '/auth/refresh', payload: { refreshToken } });
  const mySessions = async (account: { id: string; organizationId: string; email: string }, sid: string) => {
    const token = await jwt.signAsync(
      { sub: account.id, org: account.organizationId, role: UserRole.FOREMAN, email: account.email, sid },
      { secret: SECRET, issuer: ISSUER, expiresIn: 300 },
    );
    const response = await app.inject({ method: 'GET', url: '/auth/sessions', headers: { authorization: `Bearer ${token}` } });
    expect(response.statusCode).toBe(200);
    return (response.json() as { id: string }[]).map((session) => session.id);
  };

  it('ends the session of the token, with no access token — it no longer renews nor shows; the person’s other sessions stand', async () => {
    const account = (await h.company([{ role: UserRole.FOREMAN }])).accounts[0]!;
    const ended = await signedIn(account.id);
    const kept = await signedIn(account.id);

    const response = await endSession({ refreshToken: ended.tokenHash });

    expect(response.statusCode).toBe(204);
    expect(response.body).toBe('');
    expect((await refresh(ended.tokenHash)).statusCode).toBe(401);
    expect(await liveness.isLive(ended.sessionId)).toBe(false);
    expect(await mySessions(account, kept.sessionId)).toEqual([kept.sessionId]);
    expect(await liveness.isLive(kept.sessionId)).toBe(true);
    expect((await refresh(kept.tokenHash)).statusCode).toBe(200);
  });

  it('ends the session whole: a token already rotated ends the chain it belongs to — and that chain only', async () => {
    const account = (await h.company([{ role: UserRole.FOREMAN }])).accounts[0]!;
    // The same person on another device: a witness that must outlive the other chain.
    const witness = await signedIn(account.id);
    const first = await signedIn(account.id);
    const renewed = await refresh(first.tokenHash);
    expect(renewed.statusCode).toBe(200);
    const current = (renewed.json() as { refreshToken: string }).refreshToken;

    expect((await endSession({ refreshToken: first.tokenHash })).statusCode).toBe(204);

    expect(await liveness.isLive(first.sessionId)).toBe(false);
    expect((await refresh(current)).statusCode).toBe(401);
    // The rotated token presented again ended its own chain, not the person's others.
    expect(await liveness.isLive(witness.sessionId)).toBe(true);
    expect((await refresh(witness.tokenHash)).statusCode).toBe(200);
  });

  it('answers the same for every token — known, unknown, already ended — and changes nothing else', async () => {
    const account = (await h.company([{ role: UserRole.FOREMAN }])).accounts[0]!;
    const bystander = await signedIn(account.id);
    const known = await signedIn(account.id);

    const answers = [
      await endSession({ refreshToken: known.tokenHash }),
      await endSession({ refreshToken: known.tokenHash }),
      await endSession({ refreshToken: `t-${randomUUID()}` }),
    ];

    expect(answers.map((answer) => [answer.statusCode, answer.body])).toEqual([
      [204, ''],
      [204, ''],
      [204, ''],
    ]);
    expect(await liveness.isLive(bystander.sessionId)).toBe(true);
  });

  it('asks for a token: none, an empty one, a too long one or an extra field is a 400', async () => {
    for (const payload of [{}, { refreshToken: '' }, { refreshToken: 'x'.repeat(513) }, { refreshToken: 't', userId: randomUUID() }]) {
      expect((await endSession(payload)).statusCode).toBe(400);
    }
  });

  it('is rate-limited by address, like a renewal', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < IP_LIMIT + 1; i++) {
      statuses.push((await endSession({ refreshToken: `t-${randomUUID()}` })).statusCode);
    }
    expect(statuses).toContain(429);
  });
});
