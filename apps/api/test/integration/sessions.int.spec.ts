import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Controller, Get } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { ACCESS_GRANTS, JwtAuthGuard, SESSION_LIVENESS } from '../../src/app/shared/auth';
import { ResourceNotFoundException } from '../../src/app/shared/domain/exceptions/not-found.exception';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';
import { LogoutCommand } from '../../src/identity/application/commands/logout.command';
import { LogoutHandler } from '../../src/identity/application/commands/logout.handler';
import { RefreshSessionCommand } from '../../src/identity/application/commands/refresh-session.command';
import { RefreshSessionHandler } from '../../src/identity/application/commands/refresh-session.handler';
import { RevokeOtherSessionsCommand, RevokeSessionCommand } from '../../src/identity/application/commands/revoke-session.command';
import { RevokeOtherSessionsHandler, RevokeSessionHandler } from '../../src/identity/application/commands/revoke-session.handler';
import { SwitchAccountCommand } from '../../src/identity/application/commands/switch-account.command';
import { SwitchAccountHandler } from '../../src/identity/application/commands/switch-account.handler';
import { GetMySessionsQuery } from '../../src/identity/application/queries/get-my-sessions.query';
import { GetMySessionsHandler } from '../../src/identity/application/queries/get-my-sessions.handler';
import { SessionIssuer } from '../../src/identity/application/services/session-issuer.service';
import { RefreshToken } from '../../src/identity/domain/entities/refresh-token.entity';
import { InvalidRefreshTokenException } from '../../src/identity/domain/exceptions/identity.exceptions';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { RefreshTokenRepository } from '../../src/identity/infrastructure/repositories/refresh-token.repository';
import { PrismaSessionLiveness } from '../../src/identity/infrastructure/sessions/session-liveness';
import { SessionsRepository } from '../../src/identity/infrastructure/sessions/sessions.repository';
import { validationPipe } from '../../src/app/shared/presentation/validation-pipe';
import { harness } from './harness';

const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/**
 * « Mes appareils »: a session is a chain of refresh tokens — kept by a
 * refresh and a switch, ended whole, and its access tokens with it. Seen and
 * ended by the person only, in every company they work for.
 */
describe('my devices — the person’s sessions', () => {
  const h = harness();
  const identity = new IdentityPrismaService(h.prisma, h.tenant);
  const tokens = new RefreshTokenRepository(identity);
  const sessions = new SessionsRepository(identity);
  const liveness = new PrismaSessionLiveness(identity);
  const listing = new GetMySessionsHandler(sessions);
  const revoking = new RevokeSessionHandler(sessions);
  const revokingOthers = new RevokeOtherSessionsHandler(sessions);

  afterAll(async () => {
    await h.base.$disconnect();
  });

  /** Clear tokens equal to their hash; the access token's claims kept, to read the session it names. */
  function mintingIssuer() {
    const claims: { sid?: string }[] = [];
    return {
      claims,
      hashToken: (clear: string) => clear,
      issueAccessToken: async (issued: { sid?: string }) => {
        claims.push(issued);
        return { token: 'access', expiresIn: 300 };
      },
      issueRefreshToken: () => {
        const token = `r-${randomUUID()}`;
        return { token, tokenHash: token, expiresAt: new Date(Date.now() + 3_600_000) };
      },
    };
  }

  /** One person with an account in two companies, joined in both. */
  async function personInTwoCompanies() {
    const a = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const b = await h.company([{ role: UserRole.ADMIN }]);
    const atA = a.accounts[1]!;
    const { personId } = await h.base.user.findUniqueOrThrow({ where: { id: atA.id }, select: { personId: true } });
    const atB = randomUUID();
    await h.base.user.create({
      data: { id: atB, organizationId: b.organizationId, personId, role: UserRole.WORKER, active: true, joinedAt: new Date() },
    });
    return { a, b, atA, atB };
  }

  /** A session opened by a sign-in: its first token, live. */
  const signedIn = (userId: string, userAgent: string | null = null) =>
    tokens.save(
      RefreshToken.issue({ id: randomUUID(), userId, tokenHash: `t-${randomUUID()}`, expiresAt: new Date(Date.now() + 3_600_000), userAgent }),
    );

  const liveRows = (sessionId: string) =>
    h.base.refreshToken.count({ where: { sessionId, revokedAt: null, expiresAt: { gt: new Date() } } });

  it('keeps one session through refreshes and a switch of company — and names it in each access token', async () => {
    const { a, atA, atB } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const refreshing = new RefreshSessionHandler(tokens, h.users, issuer as never, issuing);
    const switching = new SwitchAccountHandler(h.users, tokens, issuer as never, issuing);
    const first = await signedIn(atA.id);

    const refreshed = await refreshing.execute(new RefreshSessionCommand(first.tokenHash, null));
    const switched = await h.as(a.organizationId, () =>
      switching.execute(new SwitchAccountCommand(atA.id, atB, refreshed.refreshToken, null)),
    );
    const again = await refreshing.execute(new RefreshSessionCommand(switched.refreshToken, null));

    const chain = await h.base.refreshToken.findMany({ where: { sessionId: first.sessionId }, orderBy: { createdAt: 'asc' } });
    expect(chain).toHaveLength(4);
    expect(chain.map((row) => row.userId)).toEqual([atA.id, atA.id, atB, atB]);
    expect(chain.filter((row) => row.revokedAt === null).map((row) => row.tokenHash)).toEqual([again.refreshToken]);
    expect(issuer.claims.map((claim) => claim.sid)).toEqual([first.sessionId, first.sessionId, first.sessionId]);
    expect(await liveness.isLive(first.sessionId)).toBe(true);
  });

  it('a reuse caught during a switch ends the whole chain — in both companies', async () => {
    const { a, atA, atB } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const switching = new SwitchAccountHandler(h.users, tokens, issuer as never, issuing);
    const first = await signedIn(atA.id);
    await h.as(a.organizationId, () => switching.execute(new SwitchAccountCommand(atA.id, atB, first.tokenHash, null)));

    // The token switched away, presented again a minute later: a theft.
    await h.base.refreshToken.updateMany({ where: { id: first.id }, data: { revokedAt: new Date(Date.now() - 60_000) } });
    await expect(
      h.as(a.organizationId, () => switching.execute(new SwitchAccountCommand(atA.id, atB, first.tokenHash, null))),
    ).rejects.toBeInstanceOf(InvalidRefreshTokenException);
    expect(await liveRows(first.sessionId)).toBe(0);
    expect(await liveness.isLive(first.sessionId)).toBe(false);
  });

  describe('an answer lost, the token presented again past the grace', () => {
    /** A phone whose renewal's answer was lost, and the person's other device — in the other company. */
    async function lostAnswer() {
      const { a, atA, atB } = await personInTwoCompanies();
      const issuer = mintingIssuer();
      const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
      const refreshing = new RefreshSessionHandler(tokens, h.users, issuer as never, issuing);
      const switching = new SwitchAccountHandler(h.users, tokens, issuer as never, issuing);
      const phone = await signedIn(atA.id);
      const other = await signedIn(atB);
      const refresh = (token: string) => refreshing.execute(new RefreshSessionCommand(token, null));
      const move = (token: string) => h.as(a.organizationId, () => switching.execute(new SwitchAccountCommand(atA.id, atB, token, null)));
      /** Eleven seconds later, by the row's own date. */
      const later = () => h.base.refreshToken.update({ where: { id: phone.id }, data: { revokedAt: new Date(Date.now() - 11_000) } });
      const standing = async () => [await liveRows(phone.sessionId), await liveRows(other.sessionId)];
      return { atA, phone, refresh, move, later, standing };
    }

    it.each(['refresh', 'move'] as const)('ends that session alone — a %s sent twice', async (route) => {
      const c = await lostAnswer();
      await c[route](c.phone.tokenHash);
      await c.later();
      await expect(c[route](c.phone.tokenHash)).rejects.toBeInstanceOf(InvalidRefreshTokenException);
      expect(await c.standing()).toEqual([0, 1]);
      expect(await liveness.isLive(c.phone.sessionId)).toBe(false);
    });

    it('a switch whose answer was lost, then a renewal: that session alone too', async () => {
      const c = await lostAnswer();
      await c.move(c.phone.tokenHash);
      await c.later();
      await expect(c.refresh(c.phone.tokenHash)).rejects.toBeInstanceOf(InvalidRefreshTokenException);
      expect(await c.standing()).toEqual([0, 1]);
    });

    it.each([
      ['never renewed since: the others stay', false, [0, 1]],
      ['renewed since: every session ends', true, [0, 0]],
    ])('the device removed from « Mes appareils » meanwhile, %s', async (_what, renewed, standing) => {
      const c = await lostAnswer();
      const next = await c.refresh(c.phone.tokenHash);
      if (renewed) {
        await c.refresh(next.refreshToken);
      }
      await revoking.execute(new RevokeSessionCommand(c.atA.id, c.phone.sessionId));
      await c.later();
      await expect(c.refresh(c.phone.tokenHash)).rejects.toBeInstanceOf(InvalidRefreshTokenException);
      expect(await c.standing()).toEqual(standing);
    });

    it.each(['refresh', 'move'] as const)('two at once, a %s: one answer, one token standing, the other device untouched', async (route) => {
      for (let round = 0; round < 5; round += 1) {
        const c = await lostAnswer();
        const both = await Promise.allSettled([c[route](c.phone.tokenHash), c[route](c.phone.tokenHash)]);
        expect(both.filter((one) => one.status === 'fulfilled').length).toBeGreaterThanOrEqual(1);
        expect(await c.standing()).toEqual([1, 1]);
      }
    });
  });

  it('renews nothing, within the grace, from a token a switch of company replaced — no token written', async () => {
    const { a, atA, atB } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const refreshing = new RefreshSessionHandler(tokens, h.users, issuer as never, issuing);
    const switching = new SwitchAccountHandler(h.users, tokens, issuer as never, issuing);
    const first = await signedIn(atA.id);
    await h.as(a.organizationId, () => switching.execute(new SwitchAccountCommand(atA.id, atB, first.tokenHash, null)));
    const before = await h.base.refreshToken.count({ where: { sessionId: first.sessionId } });

    await expect(refreshing.execute(new RefreshSessionCommand(first.tokenHash, null))).rejects.toBeInstanceOf(InvalidRefreshTokenException);
    expect(await h.base.refreshToken.count({ where: { sessionId: first.sessionId } })).toBe(before);
    // The session switched to stands: a 401, nothing else.
    expect(await liveRows(first.sessionId)).toBe(1);
  });

  it('keeps the session through renewals whose answers were lost, the flag written with the replacement', async () => {
    const { atA } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const refreshing = new RefreshSessionHandler(tokens, h.users, issuer as never, issuing);
    const first = await signedIn(atA.id);
    await refreshing.execute(new RefreshSessionCommand(first.tokenHash, null));
    await refreshing.execute(new RefreshSessionCommand(first.tokenHash, null));
    const kept = await refreshing.execute(new RefreshSessionCommand(first.tokenHash, null));

    const chain = await h.base.refreshToken.findMany({ where: { sessionId: first.sessionId }, orderBy: { createdAt: 'asc' } });
    expect(chain.map((row) => row.replacedInGrace)).toEqual([false, true, true, false]);
    expect(chain.filter((row) => row.revokedAt === null).map((row) => row.tokenHash)).toEqual([kept.refreshToken]);
  });

  it('ends every session of the person when a link renewed within the grace then served the client itself', async () => {
    const { atA, atB } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const refreshing = new RefreshSessionHandler(tokens, h.users, issuer as never, issuing);
    const elsewhere = await signedIn(atB);
    const first = await signedIn(atA.id);
    await refreshing.execute(new RefreshSessionCommand(first.tokenHash, null));
    const middle = await refreshing.execute(new RefreshSessionCommand(first.tokenHash, null));
    await refreshing.execute(new RefreshSessionCommand(middle.refreshToken, null));

    await expect(refreshing.execute(new RefreshSessionCommand(first.tokenHash, null))).rejects.toBeInstanceOf(InvalidRefreshTokenException);
    expect(await liveRows(first.sessionId)).toBe(0);
    // The person's, in every company.
    expect(await liveRows(elsewhere.sessionId)).toBe(0);
  });

  it('leaves at most one live token in the session when a token is presented three times at once after two answers lost — every refusal the same 401', async () => {
    const { atA } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const refreshing = new RefreshSessionHandler(tokens, h.users, issuer as never, issuing);
    for (let round = 0; round < 5; round += 1) {
      const first = await signedIn(atA.id);
      for (let lost = 0; lost < 3; lost += 1) {
        await refreshing.execute(new RefreshSessionCommand(first.tokenHash, null));
      }
      const all = await Promise.allSettled([1, 2, 3].map(() => refreshing.execute(new RefreshSessionCommand(first.tokenHash, null))));
      for (const one of all) {
        if (one.status === 'rejected') {
          expect(one.reason).toBeInstanceOf(InvalidRefreshTokenException);
        }
      }
      expect(await liveRows(first.sessionId)).toBeLessThanOrEqual(1);
    }
  });

  it('leaves at most one live token in the session when a token is presented twice at once within the grace — every refusal the same 401', async () => {
    const { atA } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const refreshing = new RefreshSessionHandler(tokens, h.users, issuer as never, issuing);
    for (let round = 0; round < 5; round += 1) {
      const first = await signedIn(atA.id);
      await refreshing.execute(new RefreshSessionCommand(first.tokenHash, null));
      const both = await Promise.allSettled([1, 2].map(() => refreshing.execute(new RefreshSessionCommand(first.tokenHash, null))));
      for (const one of both) {
        if (one.status === 'rejected') {
          expect(one.reason).toBeInstanceOf(InvalidRefreshTokenException);
        }
      }
      expect(await liveRows(first.sessionId)).toBeLessThanOrEqual(1);
    }
  });

  it('a renewal committed during a revoke-all does not survive it', async () => {
    const { atA } = await personInTwoCompanies();
    const held = await signedIn(atA.id);
    const nextId = randomUUID();
    let release!: () => void;
    let written!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const wrote = new Promise<void>((resolve) => (written = resolve));
    // A renewal in its transaction: its token written, the one it replaces locked — not committed yet.
    const renewal = h.base.$transaction(
      async (tx) => {
        await tx.refreshToken.create({
          data: { id: nextId, userId: atA.id, sessionId: held.sessionId, tokenHash: `t-${randomUUID()}`, expiresAt: new Date(Date.now() + 3_600_000) },
        });
        await tx.refreshToken.updateMany({ where: { id: held.id, revokedAt: null }, data: { revokedAt: new Date(), replacedBy: nextId } });
        written();
        await gate;
      },
      { timeout: 20_000 },
    );
    await wrote;
    // The new password's revocation: released only once the database shows it waiting on the row the renewal holds.
    const revoking = tokens.revokeAllForUser(atA.id);
    const waiting = async () =>
      (
        await h.base.$queryRaw<{ n: number }[]>`
          SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE '%UPDATE%refresh_tokens%'`
      )[0]!.n > 0;
    const deadline = Date.now() + 10_000;
    while (!(await waiting())) {
      if (Date.now() > deadline) {
        release();
        throw new Error('the revocation never waited on the renewal');
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    release();
    await renewal;
    await revoking;

    expect(await h.base.refreshToken.count({ where: { userId: atA.id, revokedAt: null } })).toBe(0);
  });

  it('lists the person’s live sessions in every company — chosen fields, the device from the list only, this one marked', async () => {
    const { b, atA, atB } = await personInTwoCompanies();
    const here = await signedIn(atA.id, CHROME_WINDOWS);
    const there = await signedIn(atB, 'okhttp/4.12.0');
    const odd = await signedIn(atA.id, 'Votre compte est bloqué, appelez le 99 999 999');
    const ended = await signedIn(atA.id);
    await tokens.save(ended.revoke());
    // Someone else's session is nobody's business here.
    const stranger = (await h.company([{ role: UserRole.ADMIN }])).accounts[0]!;
    await signedIn(stranger.id);

    const listed = await listing.execute(new GetMySessionsQuery(atA.id, here.sessionId));

    expect(listed.map((session) => session.id).sort()).toEqual([here.sessionId, there.sessionId, odd.sessionId].sort());
    expect(listed.find((session) => session.id === here.sessionId)).toMatchObject({ client: 'chrome', system: 'windows', current: true });
    expect(listed.find((session) => session.id === there.sessionId)).toMatchObject({
      client: 'chantia',
      system: 'android',
      current: false,
      organizationName: (await h.base.organization.findUniqueOrThrow({ where: { id: b.organizationId } })).name,
    });
    expect(listed.find((session) => session.id === odd.sessionId)).toMatchObject({ client: null, system: null });
    // Nothing else comes out: no hash, no token, no user agent.
    for (const session of listed) {
      expect(Object.keys(session).sort()).toEqual(['client', 'current', 'id', 'lastActiveAt', 'organizationName', 'since', 'system']);
    }
    expect(JSON.stringify(listed)).not.toContain('bloqué');
  });

  it('ends a session whole — every token of its chain — and the guard stops its access tokens', async () => {
    const { atA } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const refreshing = new RefreshSessionHandler(tokens, h.users, issuer as never, issuing);
    const first = await signedIn(atA.id);
    await refreshing.execute(new RefreshSessionCommand(first.tokenHash, null));
    const other = await signedIn(atA.id);

    await revoking.execute(new RevokeSessionCommand(atA.id, first.sessionId));

    expect(await h.base.refreshToken.count({ where: { sessionId: first.sessionId, revokedAt: null } })).toBe(0);
    expect(await liveness.isLive(first.sessionId)).toBe(false);
    // The person's other session stands.
    expect(await liveness.isLive(other.sessionId)).toBe(true);
    // Ended: not there any more — a second time is a 404.
    await expect(revoking.execute(new RevokeSessionCommand(atA.id, first.sessionId))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('answers someone else’s session exactly as one that does not exist — and ends neither', async () => {
    const { atA } = await personInTwoCompanies();
    const stranger = (await h.company([{ role: UserRole.ADMIN }])).accounts[0]!;
    const theirs = await signedIn(stranger.id);
    const missing = randomUUID();

    const onTheirs = await revoking.execute(new RevokeSessionCommand(atA.id, theirs.sessionId)).catch((error: Error) => error);
    const onNothing = await revoking.execute(new RevokeSessionCommand(atA.id, missing)).catch((error: Error) => error);
    const onNoId = await revoking.execute(new RevokeSessionCommand(atA.id, 'not-an-id')).catch((error: Error) => error);

    expect(onTheirs).toBeInstanceOf(ResourceNotFoundException);
    expect(onNothing).toBeInstanceOf(ResourceNotFoundException);
    expect(onNoId).toBeInstanceOf(ResourceNotFoundException);
    expect((onTheirs as Error).message.replace(theirs.sessionId, '<id>')).toBe((onNothing as Error).message.replace(missing, '<id>'));
    expect(await liveness.isLive(theirs.sessionId)).toBe(true);
  });

  it('ends every other session of the person, in every company — never the one asking; refused without one', async () => {
    const { atA, atB } = await personInTwoCompanies();
    const here = await signedIn(atA.id);
    const elsewhere = await signedIn(atA.id);
    const there = await signedIn(atB);
    const stranger = (await h.company([{ role: UserRole.ADMIN }])).accounts[0]!;
    const theirs = await signedIn(stranger.id);

    await expect(revokingOthers.execute(new RevokeOtherSessionsCommand(atA.id, undefined))).rejects.toThrow();
    expect(await liveness.isLive(elsewhere.sessionId)).toBe(true);

    await revokingOthers.execute(new RevokeOtherSessionsCommand(atA.id, here.sessionId));

    expect(await liveness.isLive(here.sessionId)).toBe(true);
    expect(await liveness.isLive(elsewhere.sessionId)).toBe(false);
    expect(await liveness.isLive(there.sessionId)).toBe(false);
    expect(await liveness.isLive(theirs.sessionId)).toBe(true);
  });

  it('a device ended from « Mes appareils » that tries to renew is refused — and the person’s kept session stands', async () => {
    const { atA } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const refreshing = new RefreshSessionHandler(tokens, h.users, issuer as never, issuing);
    const switching = new SwitchAccountHandler(h.users, tokens, issuer as never, issuing);
    const here = await signedIn(atA.id);
    const other = await signedIn(atA.id);
    const third = await signedIn(atA.id);

    // « Déconnecter les autres appareils », then one of them renews a while later
    // (its 401 made it try): past any grace, so that only the absence of a successor spares it.
    const aMinuteAgo = () =>
      h.base.refreshToken.updateMany({ where: { userId: atA.id, revokedAt: { not: null } }, data: { revokedAt: new Date(Date.now() - 60_000) } });
    await revokingOthers.execute(new RevokeOtherSessionsCommand(atA.id, here.sessionId));
    await aMinuteAgo();
    await expect(refreshing.execute(new RefreshSessionCommand(other.tokenHash, null))).rejects.toBeInstanceOf(InvalidRefreshTokenException);
    expect(await liveness.isLive(here.sessionId)).toBe(true);

    // The same through DELETE, and through a switch attempted with the ended token.
    const fourth = await signedIn(atA.id);
    await revoking.execute(new RevokeSessionCommand(atA.id, fourth.sessionId));
    await aMinuteAgo();
    await expect(refreshing.execute(new RefreshSessionCommand(fourth.tokenHash, null))).rejects.toBeInstanceOf(InvalidRefreshTokenException);
    await expect(
      h.as((await h.base.user.findUniqueOrThrow({ where: { id: atA.id } })).organizationId, () =>
        switching.execute(new SwitchAccountCommand(atA.id, atA.id, third.tokenHash, null)),
      ),
    ).rejects.toBeInstanceOf(InvalidRefreshTokenException);
    expect(await liveness.isLive(here.sessionId)).toBe(true);
    // The session kept still renews.
    await expect(refreshing.execute(new RefreshSessionCommand(here.tokenHash, null))).resolves.toBeDefined();
  });

  it('signing out ends the whole session, conditionally — a refresh that committed first is ended too', async () => {
    const { atA } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const refreshing = new RefreshSessionHandler(tokens, h.users, issuer as never, issuing);
    const first = await signedIn(atA.id);
    // The client signs out with the token it holds while a renewal already rotated it.
    await refreshing.execute(new RefreshSessionCommand(first.tokenHash, null));
    const logout = new LogoutHandler(tokens, issuer as never, h.users);

    await logout.execute(new LogoutCommand(atA.id, first.tokenHash));

    expect(await liveness.isLive(first.sessionId)).toBe(false);
    // The rotation's trail is kept: the first token still names its successor.
    expect((await h.base.refreshToken.findUniqueOrThrow({ where: { id: first.id } })).replacedBy).not.toBeNull();
  });

  it('gives a token written without a session id — by the previous code, during a deployment — a session of its own', async () => {
    const { atA } = await personInTwoCompanies();
    const id = randomUUID();
    await h.base.$executeRaw`INSERT INTO "identity"."refresh_tokens" ("id", "user_id", "token_hash", "expires_at") VALUES (${id}::uuid, ${atA.id}::uuid, ${`t-${id}`}, now() + interval '1 hour')`;
    const row = await h.base.refreshToken.findUniqueOrThrow({ where: { id } });
    expect(row.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await liveness.isLive(row.sessionId)).toBe(true);
  });

  it('a refresh under way does not carry on a session ended meanwhile', async () => {
    const { atA } = await personInTwoCompanies();
    const issuer = mintingIssuer();
    const issuing = new SessionIssuer(issuer as never, tokens, { findById: async () => null } as never);
    const first = await signedIn(atA.id);
    // The refresh read the token while it stood…
    const read = (await tokens.findByTokenHash(first.tokenHash))!;
    // …the session is ended from another device…
    await revoking.execute(new RevokeSessionCommand(atA.id, first.sessionId));
    // …and the refresh goes on: refused, nothing left standing.
    const user = (await h.base.user.findUniqueOrThrow({ where: { id: atA.id } })) as never;
    await expect(issuing.issueFor(user, { rotating: read })).rejects.toBeInstanceOf(InvalidRefreshTokenException);
    expect(await liveRows(first.sessionId)).toBe(0);
  });

  describe('through the guard, over HTTP', () => {
    const SECRET = 'test-only-secret-for-the-sessions-spec-4b1d';
    const ISSUER = 'chantia-identity';
    const jwt = new JwtService();
    let app: NestFastifyApplication;

    @Controller('probe')
    class ProbeController {
      @Get()
      probe(): { ok: true } {
        return { ok: true };
      }
    }

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true, load: [() => ({ auth: { accessTokenSecret: SECRET, issuer: ISSUER } })] }),
          JwtModule.register({}),
        ],
        controllers: [ProbeController],
        providers: [
          { provide: TenantContext, useValue: h.tenant },
          { provide: ACCESS_GRANTS, useValue: h.access },
          { provide: SESSION_LIVENESS, useValue: liveness },
          { provide: APP_GUARD, useClass: JwtAuthGuard },
        ],
      }).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      // As main.ts: the body's rules are the DTO's.
      app.useGlobalPipes(validationPipe());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
    });

    afterAll(async () => {
      await app?.close();
    });

    const tokenFor = (account: { id: string; organizationId: string; email: string }, sid?: string) =>
      jwt.signAsync(
        { sub: account.id, org: account.organizationId, role: UserRole.FOREMAN, email: account.email, ...(sid ? { sid } : {}) },
        { secret: SECRET, issuer: ISSUER, expiresIn: 300 },
      );
    const probe = (token: string) => app.inject({ method: 'GET', url: '/probe', headers: { authorization: `Bearer ${token}` } });

    it('refuses at once an access token of an ended session; one older than sessions still passes', async () => {
      const { atA } = await personInTwoCompanies();
      const session = await signedIn(atA.id);
      const withSession = await tokenFor(atA, session.sessionId);
      const older = await tokenFor(atA);

      expect((await probe(withSession)).statusCode).toBe(200);
      await revoking.execute(new RevokeSessionCommand(atA.id, session.sessionId));
      const refused = await probe(withSession);
      expect(refused.statusCode).toBe(401);
      expect(refused.json().message).toBe('Invalid or expired access token');
      // Issued before the deployment: it runs out on its own, nobody is cut off.
      expect((await probe(older)).statusCode).toBe(200);
      // A session id never issued stands for nothing.
      expect((await probe(await tokenFor(atA, randomUUID()))).statusCode).toBe(401);
    });
  });

  describe('the migration’s filling of the rows already there', () => {
    const migration = readFileSync(
      join(__dirname, '../../prisma/migrations/20261213090000_refresh_token_sessions/migration.sql'),
      'utf8',
    );
    /** The two statements that fill `session_id`: the chains, then what no chain reached. */
    const filling = migration
      .replace(/--.*$/gm, '')
      .split(';')
      .map((statement) => statement.trim())
      .filter((statement) => /^(WITH RECURSIVE|UPDATE)/.test(statement));

    it('names each chain after its first row — a lasso into a cycle stops, a cycle and an orphan stand alone', async () => {
      expect(filling).toHaveLength(2);
      const { atA } = await personInTwoCompanies();
      const id = () => randomUUID();
      const [r1, r2, r3, single, l1, c1, c2, k1, k2, orphan] = Array.from({ length: 10 }, id);
      const row = (rowId: string, replacedBy: string | null) => ({
        id: rowId,
        userId: atA.id,
        tokenHash: `t-${rowId}`,
        expiresAt: new Date(Date.now() + 3_600_000),
        replacedBy,
        sessionId: rowId,
      });

      const filled = await h.base
        .$transaction(async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '20s'`);
          await tx.refreshToken.createMany({
            data: [
              // A chain of three.
              row(r1, r2), row(r2, r3), row(r3, null),
              row(single, null),
              // A lasso: a first row leading into a cycle — no write makes one, a hand might.
              row(l1, c1), row(c1, c2), row(c2, c1),
              // A cycle with no way in.
              row(k1, k2), row(k2, k1),
              // Pointing at a row that is gone.
              row(orphan, randomUUID()),
            ],
          });
          // As before the migration: no session named yet.
          await tx.$executeRawUnsafe(`ALTER TABLE "identity"."refresh_tokens" ALTER COLUMN "session_id" DROP NOT NULL`);
          await tx.$executeRawUnsafe(`UPDATE "identity"."refresh_tokens" SET "session_id" = NULL WHERE "user_id" = '${atA.id}'`);
          for (const statement of filling) {
            await tx.$executeRawUnsafe(statement);
          }
          const rows = await tx.refreshToken.findMany({ where: { userId: atA.id }, select: { id: true, sessionId: true } });
          throw Object.assign(new Error('rolled back'), { rows });
        })
        .catch((error: { rows?: { id: string; sessionId: string }[] }) => {
          if (!error.rows) {
            throw error;
          }
          return new Map(error.rows.map((one) => [one.id, one.sessionId]));
        });

      expect([r1, r2, r3].map((one) => filled.get(one))).toEqual([r1, r1, r1]);
      expect(filled.get(single)).toBe(single);
      expect([l1, c1, c2].map((one) => filled.get(one))).toEqual([l1, l1, l1]);
      expect([k1, k2].map((one) => filled.get(one))).toEqual([k1, k2]);
      expect(filled.get(orphan)).toBe(orphan);
      // Rolled back: the column is required again, nothing of the rows stayed.
      expect(await h.base.refreshToken.count({ where: { userId: atA.id } })).toBe(0);
    });
  });
});
