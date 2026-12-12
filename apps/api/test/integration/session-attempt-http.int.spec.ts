import { randomBytes, randomUUID } from 'node:crypto';
import { ConsoleLogger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SESSION_ATTEMPT_HEADER, UserRole } from '@chantia/shared';
import { ACCESS_GRANTS, JwtAuthGuard, SESSION_LIVENESS } from '../../src/app/shared/auth';
import { DomainExceptionFilter } from '../../src/app/shared/presentation/domain-exception.filter';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { ThrottlingModule } from '../../src/app/shared/throttling';
import { EndSessionHandler } from '../../src/identity/application/commands/end-session.handler';
import { LogoutHandler } from '../../src/identity/application/commands/logout.handler';
import { RefreshSessionHandler } from '../../src/identity/application/commands/refresh-session.handler';
import { SwitchAccountHandler } from '../../src/identity/application/commands/switch-account.handler';
import { GetMySessionsHandler } from '../../src/identity/application/queries/get-my-sessions.handler';
import { endReplayedSession } from '../../src/identity/application/services/end-replayed-session';
import { SessionIssuer } from '../../src/identity/application/services/session-issuer.service';
import { RefreshToken } from '../../src/identity/domain/entities/refresh-token.entity';
import { ORGANIZATION_REPOSITORY_PORT } from '../../src/identity/domain/ports/organization-repository.port';
import { REFRESH_TOKEN_REPOSITORY_PORT } from '../../src/identity/domain/ports/refresh-token-repository.port';
import { SESSIONS_PORT } from '../../src/identity/domain/ports/sessions.port';
import { TOKEN_ISSUER_PORT, TokenIssuerPort } from '../../src/identity/domain/ports/token-issuer.port';
import { USER_REPOSITORY_PORT } from '../../src/identity/domain/ports/user-repository.port';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { RefreshTokenRepository } from '../../src/identity/infrastructure/repositories/refresh-token.repository';
import { JwtTokenIssuer } from '../../src/identity/infrastructure/security/jwt-token-issuer';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { SessionsRepository } from '../../src/identity/infrastructure/sessions/sessions.repository';
import { AuthController } from '../../src/identity/presentation/controllers/auth.controller';
import { atOnce, harness, ROUNDS } from './harness';

const SECRET = 'test-only-secret-for-the-session-attempt-spec-5b1d';
const ISSUER = 'chantia-identity';

interface Session {
  accessToken: string;
  refreshToken: string;
}

/** A renewal and a switch of company sent again with their attempt, on the real routes, guard, tokens and rows. */
describe('a session request sent again with its attempt, through HTTP', () => {
  const h = harness();
  const identity = new IdentityPrismaService(h.prisma, h.tenant);
  const tokens = new RefreshTokenRepository(identity);
  let app: NestFastifyApplication;
  let issuer: TokenIssuerPort;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [
            () => ({
              auth: { accessTokenSecret: SECRET, issuer: ISSUER },
              identity: { accessTokenSecret: SECRET, issuer: ISSUER, accessTokenTtl: 300, refreshTokenTtl: 2_592_000, invitationTtl: 600 },
              throttling: { ipLimit: 10_000, ipTtl: 60, identityLimit: 10_000, identityTtl: 60, invitationLimit: 100, invitationTtl: 60, blockDuration: 60, trustedProxyHops: 0, bffSecrets: [] },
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
        { provide: SESSION_LIVENESS, useValue: new PrismaSessionLiveness(identity) },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: REFRESH_TOKEN_REPOSITORY_PORT, useValue: tokens },
        { provide: SESSIONS_PORT, useValue: new SessionsRepository(identity) },
        { provide: USER_REPOSITORY_PORT, useValue: h.users },
        { provide: TOKEN_ISSUER_PORT, useClass: JwtTokenIssuer },
        { provide: ORGANIZATION_REPOSITORY_PORT, useValue: { findById: async () => null } },
        SessionIssuer,
        EndSessionHandler,
        LogoutHandler,
        RefreshSessionHandler,
        SwitchAccountHandler,
        GetMySessionsHandler,
      ],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.useGlobalFilters(new DomainExceptionFilter());
    app.useGlobalPipes(validationPipe());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    issuer = app.get<TokenIssuerPort>(TOKEN_ISSUER_PORT);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await app?.close();
    await h.base.$disconnect();
  });

  const draw = () => randomBytes(32).toString('hex');
  type Attempt = string | string[] | null;
  const headers = (attempt: Attempt): Record<string, string | string[]> => (attempt === null ? {} : { [SESSION_ATTEMPT_HEADER]: attempt });
  const renew = (refreshToken: string, attempt: Attempt = null) => app.inject({ method: 'POST', url: '/auth/refresh', headers: headers(attempt), payload: { refreshToken } });
  const switchTo = (session: Session, accountId: string, attempt: Attempt = null) =>
    app.inject({ method: 'POST', url: '/auth/switch', headers: { ...headers(attempt), authorization: `Bearer ${session.accessToken}` }, payload: { accountId, refreshToken: session.refreshToken } });
  const reads = async (accessToken: string) => (await app.inject({ method: 'GET', url: '/auth/sessions', headers: { authorization: `Bearer ${accessToken}` } })).statusCode;

  /** A person of two companies with two devices: this one, a renewal old, and the other. */
  async function aPhone() {
    const a = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const b = await h.company([{ role: UserRole.ADMIN }]);
    const atA = a.accounts[1]!.id;
    const { personId } = await h.base.user.findUniqueOrThrow({ where: { id: atA }, select: { personId: true } });
    const atB = randomUUID();
    await h.base.user.create({ data: { id: atB, organizationId: b.organizationId, personId, role: UserRole.FOREMAN, active: true, joinedAt: new Date() } });
    const device = async () => {
      const { token, tokenHash, expiresAt } = issuer.issueRefreshToken();
      const opened = await tokens.save(RefreshToken.issue({ id: randomUUID(), userId: atA, tokenHash, expiresAt }));
      const session = (await renew(token)).json() as Session;
      return { ...session, sessionId: opened.sessionId };
    };
    return { a, b, atA, atB, phone: await device(), other: await device() };
  }
  const standing = (sessionId: string) => h.base.refreshToken.findMany({ where: { sessionId, revokedAt: null } });
  const rows = (sessionId: string) => h.base.refreshToken.findMany({ where: { sessionId }, orderBy: { id: 'asc' } });
  const replacedSince = (session: Session, ms: number) =>
    h.base.refreshToken.updateMany({ where: { tokenHash: issuer.hashToken(session.refreshToken) }, data: { revokedAt: new Date(Date.now() - ms) } });
  type Phone = Awaited<ReturnType<typeof aPhone>>;
  const ways = [
    ['a renewal', (p: Phone, attempt: Attempt) => renew(p.phone.refreshToken, attempt)],
    ['a switch of company', (p: Phone, attempt: Attempt) => switchTo(p.phone, p.atB, attempt)],
  ] as const;

  it.each(ways)('%s: the same token again, six days later, no row written; its access token serves, and it renews', async (_label, send) => {
    const p = await aPhone();
    const attempt = draw();
    const lost = await send(p, attempt);
    expect(lost.statusCode).toBe(200);
    await replacedSince(p.phone, 6 * 86_400_000);
    const before = await rows(p.phone.sessionId);
    const again = await renewed(send(p, attempt));
    expect(again.refreshToken).toBe((lost.json() as Session).refreshToken);
    expect(await rows(p.phone.sessionId)).toEqual(before);
    expect(await reads(again.accessToken)).toBe(200);
    expect((await renew(again.refreshToken, draw())).statusCode).toBe(200);
    expect(await reads(p.other.accessToken)).toBe(200);
  });
  const renewed = async (sent: ReturnType<typeof renew>): Promise<Session> => {
    const reply = await sent;
    expect(reply.statusCode).toBe(200);
    return reply.json() as Session;
  };

  it.each(ways)('%s presented again at once with another attempt: that session ends, access token included, the other device stays', async (_label, send) => {
    const p = await aPhone();
    const first = await renewed(send(p, draw()));
    expect((await send(p, draw())).statusCode).toBe(401);
    expect((await renew(first.refreshToken)).statusCode).toBe(401);
    expect(await reads(first.accessToken)).toBe(401);
    expect(await reads(p.other.accessToken)).toBe(200);
    expect((await renew(p.other.refreshToken)).statusCode).toBe(200);
  });

  it('a malformed attempt, or two at once, counts as none: the rule without one', async () => {
    const attempt = draw();
    for (const odd of ['', 'x', attempt.toUpperCase(), `${attempt}0`, [attempt, attempt]]) {
      const p = await aPhone();
      const first = await renewed(renew(p.phone.refreshToken, odd));
      // Within the grace: another token, the first one over.
      const second = await renewed(renew(p.phone.refreshToken, odd));
      expect(second.refreshToken).not.toBe(first.refreshToken);
      expect((await standing(p.phone.sessionId)).map((row) => row.tokenHash)).toEqual([issuer.hashToken(second.refreshToken)]);
    }
  });

  it('renewed meanwhile without an attempt, then presented with it: that session ends — every one, once the last was presented', async () => {
    for (const presented of [false, true]) {
      const p = await aPhone();
      const attempt = draw();
      await renewed(renew(p.phone.refreshToken, attempt));
      let last = await renewed(renew(p.phone.refreshToken));
      if (presented) {
        last = await renewed(renew(last.refreshToken));
      }
      expect((await renew(p.phone.refreshToken, attempt)).statusCode).toBe(401);
      expect((await renew(last.refreshToken)).statusCode).toBe(401);
      expect([presented, await reads(p.other.accessToken)]).toEqual([presented, presented ? 401 : 200]);
    }
  });

  it('a switched token with its attempt is never renewed: that session alone ends', async () => {
    const p = await aPhone();
    const attempt = draw();
    await renewed(switchTo(p.phone, p.atB, attempt));
    const reply = await renew(p.phone.refreshToken, attempt);
    expect([reply.statusCode, reply.body.includes('refreshToken')]).toEqual([401, false]);
    expect(await standing(p.phone.sessionId)).toEqual([]);
    expect(await reads(p.other.accessToken)).toBe(200);
  });

  it('a switch is a 404 only while its token stands: the account arrived in disabled since, a 401; its role changed, the new one', async () => {
    const p = await aPhone();
    const attempt = draw();
    const disable = (active: boolean) => h.base.user.update({ where: { id: p.atB }, data: { active } });
    await disable(false);
    expect((await switchTo(p.phone, p.atB, attempt)).statusCode).toBe(404);
    await disable(true);
    expect(await standing(p.phone.sessionId)).toHaveLength(1);
    await renewed(switchTo(p.phone, p.atB, attempt));

    await h.base.user.update({ where: { id: p.atB }, data: { role: UserRole.SITE_MANAGER } });
    const again = await switchTo(p.phone, p.atB, attempt);
    expect([again.statusCode, again.json().user.role]).toEqual([200, UserRole.SITE_MANAGER]);

    await disable(false);
    expect((await switchTo(p.phone, p.atB, attempt)).statusCode).toBe(401);
    expect(await standing(p.phone.sessionId)).toEqual([]);
  });

  it.each(ways)('%s sent twice at once with its attempt: the same token twice, one standing', async (_label, send) => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const p = await aPhone();
      const attempt = draw();
      const replies = await atOnce([() => send(p, attempt), () => send(p, attempt)]);
      const given = replies.map((reply) => (reply.status === 'fulfilled' && reply.value.statusCode === 200 ? (reply.value.json() as Session).refreshToken : reply));
      expect(given[0]).toBe(given[1]);
      expect((await standing(p.phone.sessionId)).map((row) => row.tokenHash)).toEqual([issuer.hashToken(given[0] as string)]);
    }
  });

  it('sent twice at once without one: the loser’s 401 changes nothing for the one that renewed', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const p = await aPhone();
      // Both read the token before either replaces it.
      const read = tokens.findByTokenHash.bind(tokens);
      let waiting: (() => void)[] = [];
      vi.spyOn(tokens, 'findByTokenHash').mockImplementation(async (hash) => {
        const row = await read(hash);
        await new Promise<void>((resolve) => {
          waiting.push(resolve);
          if (waiting.length === 2) {
            waiting.forEach((go) => go());
            waiting = [];
          }
        });
        return row;
      });
      const replies = await Promise.all([renew(p.phone.refreshToken), renew(p.phone.refreshToken)]);
      vi.restoreAllMocks();
      expect(replies.map((reply) => reply.statusCode).sort()).toEqual([200, 401]);
      const winner = replies.find((reply) => reply.statusCode === 200)!.json() as Session;
      expect((await renew(winner.refreshToken)).statusCode).toBe(200);
    }
  });

  it('a renewal committed while the chain is read does not outlive the session', async () => {
    const p = await aPhone();
    const next = await renewed(renew(p.phone.refreshToken, draw()));
    const replaced = (await tokens.findByTokenHash(issuer.hashToken(p.phone.refreshToken)))!;
    let after: Session | undefined;
    await endReplayedSession(replaced, h.users, {
      findById: async (id) => {
        const link = await tokens.findById(id);
        after ??= await renewed(renew(next.refreshToken, draw()));
        return link;
      },
      revokeSession: (id) => tokens.revokeSession(id),
      revokeAllForUser: (id) => tokens.revokeAllForUser(id),
    });
    expect(await standing(p.phone.sessionId)).toEqual([]);
    expect((await renew(after!.refreshToken)).statusCode).toBe(401);
    expect(await reads(after!.accessToken)).toBe(401);
  });

  it.each([
    ['/auth/logout', true],
    ['/auth/logout/session', false],
  ])('signing out on %s with a token a switch replaced ends that session in both companies, and it alone', async (url, withAccess) => {
    const p = await aPhone();
    const atB = await renewed(switchTo(p.phone, p.atB, draw()));
    const further = await renewed(renew(atB.refreshToken, draw()));
    const reply = await app.inject({
      method: 'POST',
      url,
      headers: withAccess ? { authorization: `Bearer ${p.phone.accessToken}` } : {},
      payload: { refreshToken: p.phone.refreshToken },
    });
    expect(reply.statusCode).toBe(204);
    expect(await standing(p.phone.sessionId)).toEqual([]);
    expect((await renew(further.refreshToken)).statusCode).toBe(401);
    expect(await reads(further.accessToken)).toBe(401);
    expect(await reads(p.other.accessToken)).toBe(200);
  });

  it('writes neither the attempt nor a token in the logs, refusals and errors included', async () => {
    const written: string[] = [];
    const keep = (chunk: unknown) => {
      written.push(String(chunk));
      return true;
    };
    app.useLogger(new ConsoleLogger());
    vi.spyOn(process.stdout, 'write').mockImplementation(keep);
    vi.spyOn(process.stderr, 'write').mockImplementation(keep);
    const p = await aPhone();
    const [attempt, other] = [draw(), draw()];
    const given = await renewed(renew(p.phone.refreshToken, attempt));
    await renew(p.phone.refreshToken, attempt);
    await renew(p.phone.refreshToken, `${attempt}0`);
    vi.spyOn(tokens, 'findByTokenHash').mockRejectedValueOnce(new Error('database away'));
    expect((await renew(p.phone.refreshToken, attempt)).statusCode).toBe(500);
    expect((await renew(p.phone.refreshToken, other)).statusCode).toBe(401);
    vi.restoreAllMocks();
    app.useLogger(false);
    const text = written.join('');
    expect(text).toContain('database away');
    expect(text).toContain(p.phone.sessionId);
    for (const secret of [attempt, other, p.phone.refreshToken, given.refreshToken, issuer.hashToken(given.refreshToken)]) {
      expect(text).not.toContain(secret);
    }
  });
});
