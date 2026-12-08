import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { LastAdministratorException } from '../../src/app/access/domain/access.exceptions';
import { LogoutCommand } from '../../src/identity/application/commands/logout.command';
import { LogoutHandler } from '../../src/identity/application/commands/logout.handler';
import { RefreshSessionCommand } from '../../src/identity/application/commands/refresh-session.command';
import { RefreshSessionHandler } from '../../src/identity/application/commands/refresh-session.handler';
import { SessionIssuer } from '../../src/identity/application/services/session-issuer.service';
import { SwitchAccountCommand } from '../../src/identity/application/commands/switch-account.command';
import { SwitchAccountHandler } from '../../src/identity/application/commands/switch-account.handler';
import { InvalidRefreshTokenException, PersonSharedException } from '../../src/identity/domain/exceptions/identity.exceptions';
import { RefreshToken } from '../../src/identity/domain/entities/refresh-token.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { RefreshTokenRepository } from '../../src/identity/infrastructure/repositories/refresh-token.repository';
import { atOnce, harness, ROUNDS } from './harness';

/**
 * One person, an account in each of two companies — with the real tenant
 * filter. What concerns the person must see both accounts, though each request
 * runs as one company: the filter would hide the other.
 */
describe('a person with accounts in two companies', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  /** Company A's account, then a second account of the same person in company B (as PR 2b will make). */
  async function personInTwoCompanies() {
    const a = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const b = await h.company([{ role: UserRole.ADMIN }]);
    const atA = a.accounts[1]!;
    const { personId } = await h.base.user.findUniqueOrThrow({ where: { id: atA.id }, select: { personId: true } });
    const atB = randomUUID();
    await h.base.user.create({
      data: { id: atB, organizationId: b.organizationId, personId, role: UserRole.WORKER, active: true },
    });
    return { a, b, personId, atA, atB };
  }

  it('lists every account of the person from either company — so a new password closes both', async () => {
    const { a, b, atA, atB } = await personInTwoCompanies();

    await expect(h.as(a.organizationId, () => h.users.accountIdsOfPerson(atA.id))).resolves.toEqual(
      expect.arrayContaining([atA.id, atB]),
    );
    await expect(h.as(b.organizationId, () => h.users.accountIdsOfPerson(atB))).resolves.toHaveLength(2);
  });

  it('lets neither company rename a person the other also has', async () => {
    const { a, personId, atA } = await personInTwoCompanies();

    await expect(h.as(a.organizationId, () => h.users.change(atA.id, { lastName: 'Renommé' }))).rejects.toBeInstanceOf(
      PersonSharedException,
    );
    const person = await h.base.person.findUniqueOrThrow({ where: { id: personId } });
    expect(person.lastName).not.toBe('Renommé');
  });

  it('keeps the person when one company deletes its account, and removes them with the last', async () => {
    const { a, b, personId, atA, atB } = await personInTwoCompanies();

    await h.as(a.organizationId, () => h.users.delete(atA.id));
    expect(await h.base.person.findUnique({ where: { id: personId } })).not.toBeNull();
    expect(await h.base.user.findUnique({ where: { id: atB } })).not.toBeNull();

    await h.as(b.organizationId, () => h.users.delete(atB));
    expect(await h.base.person.findUnique({ where: { id: personId } })).toBeNull();
  });

  /**
   * PR 2b: an account in B for a person who already signs in at A. Until the
   * person accepts it, it is an invitation — however much the password says
   * they could sign in.
   */
  async function invitedToB(role: UserRole) {
    const a = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const b = await h.company([{ role: UserRole.ADMIN }]);
    const atA = a.accounts[1]!;
    const { personId } = await h.base.user.findUniqueOrThrow({ where: { id: atA.id }, select: { personId: true } });
    const atB = randomUUID();
    await h.base.user.create({ data: { id: atB, organizationId: b.organizationId, personId, role, active: true } });
    await h.as(b.organizationId, () => h.access.fromRole({ id: atB, organizationId: b.organizationId, role }));
    return { a, b, personId, atA, atB };
  }

  it('does not count an invited administrator as one, until they accept', async () => {
    const { b, atB } = await invitedToB(UserRole.ADMIN);
    const before = await h.activeAdministrators(b.organizationId);

    expect(before).not.toContain(atB);
    expect(before).toHaveLength(1);

    await h.base.user.update({ where: { id: atB }, data: { joinedAt: new Date() } });
    expect(await h.activeAdministrators(b.organizationId)).toContain(atB);
  });

  it('never signs in to an invitation, and gives it no standing — the person’s own account opens', async () => {
    const { atA, atB } = await invitedToB(UserRole.ADMIN);
    const { person } = await h.base.user.findUniqueOrThrow({ where: { id: atA.id }, include: { person: true } });

    const opened = await h.users.findSignInAccount(person.email);
    expect(opened?.id).toBe(atA.id);
    expect((await h.access.standingOf(atB)).active).toBe(false);
  });

  it('will not let the only administrator step down on the strength of an invited one', async () => {
    // The company's only administrator steps down while an invited one waits:
    // refused — the invitation is nobody yet.
    const { b, atB } = await invitedToB(UserRole.ADMIN);
    const [admin] = b.accounts;

    await expect(
      h.as(b.organizationId, () => h.users.change(admin!.id, { role: UserRole.FOREMAN })),
    ).rejects.toBeInstanceOf(LastAdministratorException);
    expect(await h.activeAdministrators(b.organizationId)).toEqual([admin!.id]);
    expect(await h.activeAdministrators(b.organizationId)).not.toContain(atB);
  });

  it.each(Array.from({ length: ROUNDS }, (_, round) => round))(
    'two companies deleting the person’s two accounts at once: the person goes, exactly once (round %i)',
    async () => {
      const { a, b, personId, atA, atB } = await personInTwoCompanies();

      const results = await atOnce<void>([
        () => h.as(a.organizationId, () => h.users.delete(atA.id)),
        () => h.as(b.organizationId, () => h.users.delete(atB)),
      ]);

      expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
      expect(await h.base.user.count({ where: { personId } })).toBe(0);
      // No person left behind with their password and their name.
      expect(await h.base.person.findUnique({ where: { id: personId } })).toBeNull();
    },
  );

  it('without the person’s lock, the same race leaves a person with no account', async () => {
    let orphans = 0;
    for (let round = 0; round < ROUNDS; round += 1) {
      const { personId, atA, atB } = await personInTwoCompanies();
      const naive = (accountId: string) =>
        h.base.$transaction(async (tx) => {
          await tx.user.delete({ where: { id: accountId } });
          await tx.$executeRawUnsafe('SELECT pg_sleep(0.05)');
          const left = await tx.user.count({ where: { personId } });
          if (left === 0) {
            await tx.person.delete({ where: { id: personId } });
          }
        });
      await atOnce([() => naive(atA.id), () => naive(atB)]);
      if (await h.base.person.findUnique({ where: { id: personId } })) {
        orphans += 1;
      }
    }
    expect(orphans).toBeGreaterThan(0);
  });

  it.each(Array.from({ length: ROUNDS }, (_, round) => round))(
    'a rename during the acceptance: both land, neither waits on the other forever (round %i)',
    async () => {
      // A new person's invitation: renamed by the company while they accept it.
      const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN, password: false }]);
      const [admin, invitee] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
      const invitationId = randomUUID();
      await h.base.invitation.create({
        data: { id: invitationId, userId: invitee.id, tokenHash: `hash-${invitationId}`, expiresAt: new Date(Date.now() + 3_600_000), invitedById: admin.id },
      });
      await h.withCode(invitationId);

      const [rename, acceptance] = await atOnce<unknown>([
        () => h.as(organizationId, () => h.users.change(invitee.id, { lastName: 'Renommé' })),
        () => h.invitations.acceptWithPassword(invitationId, `hash-${invitationId}`, invitee.id, 'scrypt$chosen', new Date(), `code-${invitationId}`),
      ]);

      expect(rename?.status).toBe('fulfilled');
      expect(acceptance).toMatchObject({ status: 'fulfilled', value: true });
      const row = await h.base.user.findUniqueOrThrow({ where: { id: invitee.id }, include: { person: true } });
      expect(row.person).toMatchObject({ lastName: 'Renommé', passwordHash: 'scrypt$chosen' });
      expect(row.joinedAt).not.toBeNull();
    },
  );

  describe('switching between them (PR 2b)', () => {
    const tokens = new RefreshTokenRepository(new IdentityPrismaService(h.prisma, h.tenant));

    /** P joined at A and at B. */
    async function joinedInBoth() {
      const scene = await personInTwoCompanies();
      await h.base.user.update({ where: { id: scene.atB }, data: { joinedAt: new Date() } });
      return scene;
    }
    const liveToken = (userId: string) =>
      RefreshToken.issue({ id: randomUUID(), userId, tokenHash: `t-${randomUUID()}`, expiresAt: new Date(Date.now() + 3_600_000), userAgent: null });

    it('lists both companies from either, with their names — and opens B’s account from A, in B', async () => {
      const { a, b, personId, atA, atB } = await joinedInBoth();

      const choices = await h.as(a.organizationId, () => h.users.accountChoicesOf(personId));
      expect(choices.map((choice) => choice.accountId).sort()).toEqual([atA.id, atB].sort());
      expect(choices.find((choice) => choice.accountId === atB)?.organizationId).toBe(b.organizationId);

      const opened = await h.as(a.organizationId, () => h.users.openAccountOfPerson(personId, atB, new Date()));
      expect(opened).toMatchObject({ id: atB, organizationId: b.organizationId });
      expect((await h.base.user.findUniqueOrThrow({ where: { id: atB } })).lastUsedAt).not.toBeNull();
    });

    it('leaves the request in its own company: after opening B’s account, the next query still sees A only', async () => {
      const { a, personId, atA, atB } = await joinedInBoth();

      await h.as(a.organizationId, async () => {
        await h.users.openAccountOfPerson(personId, atB, new Date());
        // Same request, after the switch's read: A's filter again.
        expect(await h.users.findById(atA.id)).not.toBeNull();
        expect(await h.users.findById(atB)).toBeNull();
      });
    });

    /** Past the grace two tabs renewing together get: the rotation dated a minute back. */
    const aMinuteLater = (userIds: string[]) =>
      h.base.refreshToken.updateMany({
        where: { userId: { in: userIds }, replacedBy: { not: null } },
        data: { revokedAt: new Date(Date.now() - 60_000) },
      });

    /** Clear tokens equal to their hash, so a test can present one it read back. */
    const mintingIssuer = () => ({
      hashToken: (clear: string) => clear,
      issueAccessToken: async () => ({ token: 'access', expiresIn: 300 }),
      issueRefreshToken: () => {
        const token = `r-${randomUUID()}`;
        return { token, tokenHash: token, expiresAt: new Date(Date.now() + 3_600_000) };
      },
    });

    it('a stolen token, switched to B by the thief, then reused by the victim: the thief’s session at B ends too', async () => {
      const { a, atA, atB } = await joinedInBoth();
      const tokenIssuer = mintingIssuer();
      const sessions = new SessionIssuer(tokenIssuer as never, tokens, { findById: async () => null } as never);
      const switching = new SwitchAccountHandler(h.users, tokens, tokenIssuer as never, sessions);
      const refreshing = new RefreshSessionHandler(tokens, h.users, tokenIssuer as never, sessions);
      // The victim's session at A; the thief holds a copy of its refresh token.
      const stolen = await tokens.save(liveToken(atA.id));

      // The thief switches first: a session at B, the one at A replaced.
      const thief = await h.as(a.organizationId, () =>
        switching.execute(new SwitchAccountCommand(atA.id, atB, stolen.tokenHash, null)),
      );
      expect((await tokens.findByTokenHash(thief.refreshToken))?.isUsable()).toBe(true);
      await aMinuteLater([atA.id, atB]);

      // The victim refreshes with the token they still hold: a reuse.
      await expect(refreshing.execute(new RefreshSessionCommand(stolen.tokenHash, null))).rejects.toBeInstanceOf(
        InvalidRefreshTokenException,
      );
      // Every session of the person, in both companies — the thief's at B included.
      expect((await tokens.findByTokenHash(thief.refreshToken))?.isRevoked()).toBe(true);
      expect(await h.base.refreshToken.count({ where: { userId: { in: [atA.id, atB] }, revokedAt: null } })).toBe(0);
    });

    it('the same theft, replayed on /auth/switch: the thief’s session at B ends too', async () => {
      const { a, atA, atB } = await joinedInBoth();
      const sessions = new SessionIssuer(mintingIssuer() as never, tokens, { findById: async () => null } as never);
      const switching = new SwitchAccountHandler(h.users, tokens, mintingIssuer() as never, sessions);
      const stolen = await tokens.save(liveToken(atA.id));
      const thief = await h.as(a.organizationId, () =>
        switching.execute(new SwitchAccountCommand(atA.id, atB, stolen.tokenHash, null)),
      );

      await aMinuteLater([atA.id, atB]);
      // The victim, still on A, tries to switch with the token they hold.
      await expect(
        h.as(a.organizationId, () => switching.execute(new SwitchAccountCommand(atA.id, atB, stolen.tokenHash, null))),
      ).rejects.toBeInstanceOf(InvalidRefreshTokenException);
      expect((await tokens.findByTokenHash(thief.refreshToken))?.isRevoked()).toBe(true);
    });

    it('signing out everywhere from A ends the sessions a switch opened at B', async () => {
      const { atA, atB } = await joinedInBoth();
      await tokens.save(liveToken(atA.id));
      await tokens.save(liveToken(atB));
      const logout = new LogoutHandler(tokens, mintingIssuer() as never, h.users);

      await logout.execute(new LogoutCommand(atA.id, null));

      expect(await h.base.refreshToken.count({ where: { userId: { in: [atA.id, atB] }, revokedAt: null } })).toBe(0);
    });

    it('refuses a switch made with someone else’s refresh token — end to end, nothing changes', async () => {
      const { a, atA, atB } = await joinedInBoth();
      const stranger = (await h.company([{ role: UserRole.ADMIN }])).accounts[0]!;
      const theirs = await tokens.save(liveToken(stranger.id));
      const switching = new SwitchAccountHandler(
        h.users,
        tokens,
        { hashToken: (clear: string) => clear } as never,
        { issueFor: async () => ({}) } as never,
      );

      await expect(
        h.as(a.organizationId, () => switching.execute(new SwitchAccountCommand(atA.id, atB, theirs.tokenHash, null))),
      ).rejects.toBeInstanceOf(InvalidRefreshTokenException);
      // The stranger's session lives on; B was not opened.
      expect((await h.base.refreshToken.findUniqueOrThrow({ where: { id: theirs.id } })).revokedAt).toBeNull();
      expect((await h.base.user.findUniqueOrThrow({ where: { id: atB } })).lastUsedAt).toBeNull();
    });

    it('never opens a deactivated account, one not joined, or another person’s', async () => {
      const { a, personId, atB } = await personInTwoCompanies(); // B not joined
      const stranger = (await h.company([{ role: UserRole.ADMIN }])).accounts[0]!;

      expect(await h.as(a.organizationId, () => h.users.openAccountOfPerson(personId, atB, new Date()))).toBeNull();
      expect(await h.as(a.organizationId, () => h.users.openAccountOfPerson(personId, stranger.id, new Date()))).toBeNull();
      await h.base.user.update({ where: { id: atB }, data: { joinedAt: new Date(), active: false } });
      expect(await h.as(a.organizationId, () => h.users.openAccountOfPerson(personId, atB, new Date()))).toBeNull();
    });

    it.each(Array.from({ length: ROUNDS }, (_, round) => round))(
      'one session switched twice at once: replaced once, never two live (round %i)',
      async () => {
        const { atA, atB } = await joinedInBoth();
        const session = await tokens.save(liveToken(atA.id));

        const results = await atOnce<unknown>([
          () => tokens.replace(session, liveToken(atB)),
          () => tokens.replace(session, liveToken(atB)),
        ]);

        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        const live = await h.base.refreshToken.count({ where: { userId: { in: [atA.id, atB] }, revokedAt: null } });
        expect(live).toBe(1);
      },
    );
  });
});
