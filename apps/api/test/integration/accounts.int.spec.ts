import { afterAll, describe, expect, it } from 'vitest';
import { Transaction } from '../../src/app/shared/auth';
import { UserRole } from '@chantia/shared';
import { LastAdministratorException } from '../../src/app/access/domain/access.exceptions';
import { StaleEditException } from '../../src/app/shared/domain/exceptions/stale-edit.exception';
import { atOnce, harness, ROUNDS } from './harness';

/**
 * What the unit suite can only simulate: two writes racing on a real Postgres,
 * each in its own transaction. The rules hold whichever one the database lets
 * through first — so the assertions are about the end state, never the order.
 */
const h = harness();

afterAll(async () => {
  await h.base.$disconnect();
});

/** Widens the window between reading and writing, inside the transaction — where the lock must hold. */
const slowly = async (_current: unknown, tx: Transaction) => {
  await (tx as unknown as { $executeRawUnsafe(sql: string): Promise<unknown> }).$executeRawUnsafe('SELECT pg_sleep(0.05)');
};

describe('the last administrator, under real concurrency', () => {
  it.each(Array.from({ length: ROUNDS }, (_, round) => round))(
    'two administrators deactivating each other at once: one goes, one stays (round %i)',
    async () => {
      const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.ADMIN }]);
      const [a, b] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];

      const outcomes = await atOnce([
        () => h.as(organizationId, () => h.users.change(b.id, { active: false }, slowly)),
        () => h.as(organizationId, () => h.users.change(a.id, { active: false }, slowly)),
      ]);

      expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
      const refused = outcomes.find((outcome) => outcome.status === 'rejected');
      expect(refused && 'reason' in refused ? refused.reason : null).toBeInstanceOf(LastAdministratorException);
      expect(await h.activeAdministrators(organizationId)).toHaveLength(1);
    },
  );

  it.each(Array.from({ length: ROUNDS }, (_, round) => round))(
    'two administrators demoting each other at once: the company keeps one (round %i)',
    async () => {
      const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.ADMIN }]);
      const [a, b] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];

      await atOnce([
        () => h.as(organizationId, () => h.users.change(b.id, { role: UserRole.FOREMAN }, slowly)),
        () => h.as(organizationId, () => h.users.change(a.id, { role: UserRole.FOREMAN }, slowly)),
      ]);

      expect(await h.activeAdministrators(organizationId)).toHaveLength(1);
    },
  );

  /**
   * The control: the same rule written the naive way — count, then write, no
   * lock — under the same gate. It must lose the company's last administrator
   * at least once, or the races above prove nothing: they would pass with the
   * lock taken out too.
   */
  it('without the lock, the same race leaves the company with no administrator', async () => {
    let lost = 0;
    for (let round = 0; round < ROUNDS; round += 1) {
      const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.ADMIN }]);
      const naive = (target: string) =>
        h.base.$transaction(async (tx) => {
          const others = await tx.user.count({ where: { organizationId, active: true, id: { not: target } } });
          await tx.$executeRawUnsafe('SELECT pg_sleep(0.05)');
          if (others >= 1) {
            await tx.user.update({ where: { id: target }, data: { active: false } });
          }
        });
      await atOnce(accounts.map((account) => () => naive(account.id)));
      if ((await h.activeAdministrators(organizationId)).length === 0) {
        lost += 1;
      }
    }
    expect(lost).toBeGreaterThan(0);
  });

  it('an invited administrator who never set a password does not count as the one left', async () => {
    const { organizationId, accounts } = await h.company([
      { role: UserRole.ADMIN },
      { role: UserRole.ADMIN, password: false },
    ]);
    const [active] = accounts as [(typeof accounts)[number]];

    await expect(h.as(organizationId, () => h.users.change(active.id, { active: false }))).rejects.toBeInstanceOf(
      LastAdministratorException,
    );
    expect(await h.activeAdministrators(organizationId)).toEqual([active.id]);
  });
});

describe('a sign-in racing a demotion', () => {
  it.each(Array.from({ length: ROUNDS }, (_, round) => round))('never puts the former role back (round %i)', async () => {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.ADMIN }]);
    const [, b] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];

    await atOnce<unknown>([
      () => h.as(organizationId, () => h.users.change(b.id, { role: UserRole.FOREMAN }, slowly)),
      () => h.as(organizationId, () => h.users.update(b.id, { lastLoginAt: new Date() })),
    ]);

    const row = await h.base.user.findUniqueOrThrow({ where: { id: b.id }, include: { person: true } });
    expect(row.role).toBe('foreman');
    // The sign-in is the person's since people (PR 2a).
    expect(row.person.lastLoginAt).not.toBeNull();
    const profiles = await h.base.userAccess.findMany({ where: { userId: b.id }, include: { profile: true } });
    expect(profiles.map((access) => access.profile.baseKey)).toEqual(['foreman']);
  });
});

describe('a change made on an account changed since', () => {
  it('is refused, and nothing of it is written — the person’s rename rolled back with it', async () => {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const [, b] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
    const readAt = (await h.base.user.findUniqueOrThrow({ where: { id: b.id } })).updatedAt;
    // Someone else changes the account meanwhile.
    await h.as(organizationId, () => h.users.change(b.id, { role: UserRole.WORKER }));

    await expect(
      h.as(organizationId, () => h.users.change(b.id, { lastName: 'Byron', active: false, expectedUpdatedAt: readAt })),
    ).rejects.toBeInstanceOf(StaleEditException);

    const row = await h.base.user.findUniqueOrThrow({ where: { id: b.id }, include: { person: true } });
    expect(row.active).toBe(true);
    expect(row.role).toBe('worker');
    expect(row.person.lastName).not.toBe('Byron');
  });

  it('is written when the account is still as read', async () => {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const [, b] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
    const readAt = (await h.base.user.findUniqueOrThrow({ where: { id: b.id } })).updatedAt;

    await expect(h.as(organizationId, () => h.users.change(b.id, { lastName: 'Byron', expectedUpdatedAt: readAt }))).resolves.toMatchObject({
      lastName: 'Byron',
    });
  });

  it('is not refused because the account signed in, or was switched to, meanwhile — that is no change of it', async () => {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const [, b] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
    const readAt = (await h.base.user.findUniqueOrThrow({ where: { id: b.id } })).updatedAt;
    const { personId } = await h.base.user.findUniqueOrThrow({ where: { id: b.id }, select: { personId: true } });
    // Its owner signs in, then is switched to it, while the administrator edits the copy read before.
    await h.users.update(b.id, { lastLoginAt: new Date() });
    await h.as(organizationId, () => h.users.openAccountOfPerson(personId, b.id, new Date()));

    const after = await h.base.user.findUniqueOrThrow({ where: { id: b.id } });
    expect(after.updatedAt.getTime()).toBe(readAt.getTime());
    expect(after.lastUsedAt).not.toBeNull();
    await expect(h.as(organizationId, () => h.users.change(b.id, { lastName: 'Byron', expectedUpdatedAt: readAt }))).resolves.toMatchObject({
      lastName: 'Byron',
    });
  });
});
