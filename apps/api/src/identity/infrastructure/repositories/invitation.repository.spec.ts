import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InvitationStatus, invitationStatusOf } from '@chantia/shared';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { InvitationRepository } from './invitation.repository';

/**
 * The query side of the invitations screen, against a Prisma double.
 *
 * Two things here are worth testing without a database, because both are places
 * where a rule is written *twice* and can drift:
 *
 *   1. **The status filter.** It is derived, not stored, so filtering on it
 *      means saying in SQL what `invitationStatusOf` says in TypeScript. A third
 *      spelling of "still open" is how a list stops matching the badge it draws.
 *   2. **The tenant clause.** `invitations` carries no `organization_id`, so
 *      nothing in the database enforces the boundary — only this `where` does.
 *
 * The ordering is asserted for the same reason: "pending first" is the screen's
 * default, and it has to hold across pages, which only SQL can promise.
 */

const NOW_ISH = 1000;

function setup(rows: unknown[] = []) {
  const findMany = vi.fn(async (..._args: unknown[]) => rows);
  const count = vi.fn(async (..._args: unknown[]) => rows.length);
  const findUnique = vi.fn(async (..._args: unknown[]) => rows[0] ?? null);
  const updateMany = vi.fn(async (..._args: unknown[]) => ({ count: 1 }));
  const deleteMany = vi.fn(async (..._args: unknown[]) => ({ count: 3 }));
  /** The accounts a search matched, on their visible names. */
  const named = vi.fn(async (..._args: unknown[]) => [{ id: 'u-1' }]);
  /** Raw writes: the sweep of the wrong-code counts. */
  const swept = vi.fn(async (..._args: unknown[]) => 0);

  const prisma = {
    invitation: { findMany, count, findUnique, updateMany, deleteMany },
    $queryRaw: named,
    $executeRaw: swept,
  } as unknown as TenantPrismaClient;

  return {
    findMany,
    count,
    findUnique,
    updateMany,
    deleteMany,
    named,
    swept,
    repository: new InvitationRepository(prisma),
  };
}

/** The shape the assertions read out of the `where` clause Prisma was handed. */
interface WhereClause {
  acceptedAt?: unknown;
  expiresAt?: { gt?: Date; lte?: Date };
  user: { organizationId: string; id?: unknown; person?: { OR?: unknown[] } };
}

function whereOf(mock: { mock: { calls: unknown[][] } }): WhereClause {
  return (mock.mock.calls[0][0] as { where: WhereClause }).where;
}

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'inv-1',
    userId: 'user-1',
    invitedById: 'admin-1',
    expiresAt: new Date(Date.now() + NOW_ISH),
    acceptedAt: null,
    createdAt: new Date(),
    // Accounts, each with its person: names and emails are the person's.
    user: { id: 'user-1', person: { email: 'karim@exemple.fr', firstName: 'Karim', lastName: 'Benali' } },
    invitedBy: { id: 'admin-1', person: { email: 'admin@exemple.fr', firstName: 'Abdellatif', lastName: 'Ellouze' } },
    ...overrides,
  };
}

describe('InvitationRepository.search', () => {
  let harness: ReturnType<typeof setup>;

  beforeEach(() => {
    harness = setup([row()]);
  });

  it('scopes to the caller’s organization, always', async () => {
    await harness.repository.search({ organizationId: 'org-1' });

    const where = whereOf(harness.findMany);
    expect(where.user.organizationId).toBe('org-1');
  });

  it('orders pending first, then expired, then accepted — in SQL', async () => {
    await harness.repository.search({ organizationId: 'org-1' });

    const { orderBy } = harness.findMany.mock.calls[0][0] as { orderBy: unknown };
    expect(orderBy).toEqual([
      // Only accepted rows carry a date here, so nulls first separates "still
      // open or missed" from "done"…
      { acceptedAt: { sort: 'asc', nulls: 'first' } },
      // …and within the nulls, the furthest expiry first puts live above lapsed.
      { expiresAt: 'desc' },
      // Sent at once, they expire at once: the id keeps the pages apart.
      { id: 'asc' },
    ]);
  });

  it('turns "pending" into the same rule the badge uses', async () => {
    await harness.repository.search({ organizationId: 'org-1', status: InvitationStatus.PENDING });

    const where = whereOf(harness.findMany);
    expect(where.acceptedAt).toBeNull();
    expect(where.expiresAt?.gt).toBeInstanceOf(Date);
  });

  it('turns "expired" into the mirror of it', async () => {
    await harness.repository.search({ organizationId: 'org-1', status: InvitationStatus.EXPIRED });

    const where = whereOf(harness.findMany);
    expect(where.acceptedAt).toBeNull();
    expect(where.expiresAt?.lte).toBeInstanceOf(Date);
  });

  it('turns "accepted" into "has a date"', async () => {
    await harness.repository.search({ organizationId: 'org-1', status: InvitationStatus.ACCEPTED });

    const where = whereOf(harness.findMany);
    expect(where.acceptedAt).toEqual({ not: null });
  });

  it('searches the visible names and the address — never the person’s own name — in the company named', async () => {
    await harness.repository.search({ organizationId: 'org-1', search: '  Benali ' });

    const [sql, ...args] = harness.named.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toContain('u."organization_id" = ?::uuid');
    // The names the company may see — the invited one until the person joins —
    // come in as the shared SQL fragments of visibleIdentity.
    const fragments = args.filter((arg): arg is { sql: string } => typeof arg === 'object' && arg !== null && 'sql' in arg);
    expect(fragments.map((fragment) => fragment.sql).join(' ')).toContain('invited_first_name');
    expect(args).toContain('org-1');
    expect(args).toContain('%Benali%');
    const where = whereOf(harness.findMany);
    expect(where.user.organizationId).toBe('org-1');
    expect(where.user.id).toEqual({ in: ['u-1'] });
    expect(where.user.person).toBeUndefined();
  });

  it('ignores a search made only of spaces', async () => {
    await harness.repository.search({ organizationId: 'org-1', search: '   ' });

    const where = whereOf(harness.findMany);
    expect(where.user.person).toBeUndefined();
  });

  it('joins both sides in the same query, and hangs them off the entity', async () => {
    const result = await harness.repository.search({ organizationId: 'org-1' });

    const { include } = harness.findMany.mock.calls[0][0] as { include: unknown };
    // One query for the page. A second one per row to name the inviter would be
    // the classic N+1 — and it is what this replaced.
    expect(include).toEqual({ user: { include: { person: true } }, invitedBy: { include: { person: true } } });
    expect(result.items[0].invitee?.email).toBe('karim@exemple.fr');
    expect(result.items[0].invitedBy?.firstName).toBe('Abdellatif');
    expect(result.items[0].invitedById).toBe('admin-1');
  });

  it('leaves the inviter null when that account is gone, id included', async () => {
    // `ON DELETE SET NULL`: deleting the manager who invited must not take
    // somebody else's pending invitation with it. Both go null together, which
    // is what tells this apart from "the relation was not loaded".
    const orphan = setup([row({ invitedById: null, invitedBy: null })]);

    const result = await orphan.repository.search({ organizationId: 'org-1' });

    expect(result.items[0].invitedBy).toBeNull();
    expect(result.items[0].hasKnownInviter()).toBe(false);
  });

  it('says "not loaded" rather than "gone" when only the relation is missing', async () => {
    // The write paths read an invitation without its relations; the id is still
    // there, and that is the difference.
    const bare = setup([row({ invitedBy: undefined })]);

    const result = await bare.repository.search({ organizationId: 'org-1' });

    expect(result.items[0].invitedBy).toBeNull();
    expect(result.items[0].hasKnownInviter()).toBe(true);
  });

  it('returns entities whose status derives from their own dates', async () => {
    const mixed = setup([
      row(),
      row({ id: 'inv-2', acceptedAt: new Date() }),
      row({ id: 'inv-3', expiresAt: new Date(Date.now() - 60_000) }),
    ]);

    const result = await mixed.repository.search({ organizationId: 'org-1' });

    expect(result.items.map((item) => invitationStatusOf(item))).toEqual([
      InvitationStatus.PENDING,
      InvitationStatus.ACCEPTED,
      InvitationStatus.EXPIRED,
    ]);
  });
});

describe('InvitationRepository, the rest of the port', () => {
  it('reads one invitation by id', async () => {
    const harness = setup([row()]);

    const invitation = await harness.repository.findById('inv-1');

    expect(invitation?.id).toBe('inv-1');
    expect(harness.findUnique).toHaveBeenCalledWith({ where: { id: 'inv-1' } });
  });

  it('reads one by token hash — the only lookup an invitee can trigger', async () => {
    const harness = setup([row()]);

    await harness.repository.findByTokenHash('sha256');

    expect(harness.findUnique).toHaveBeenCalledWith({ where: { tokenHash: 'sha256' } });
  });

  it('answers null for an unknown id rather than throwing', async () => {
    const harness = setup([]);

    expect(await harness.repository.findById('nope')).toBeNull();
  });

  it('closes outstanding invitations by EXPIRING them, never by accepting them', async () => {
    const harness = setup();
    const at = new Date('2026-09-02T10:00:00Z');

    await harness.repository.revokeOutstandingFor('user-1', at);

    // This is the bug that shipped once: marking them accepted made them
    // unusable — the goal — but told the invitations screen that somebody had
    // joined when nobody had.
    expect(harness.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', acceptedAt: null, expiresAt: { gt: at } },
      data: { expiresAt: at },
    });
  });

  it('leaves already-closed invitations alone', async () => {
    const harness = setup();

    await harness.repository.revokeOutstandingFor('user-1', new Date());

    const { where } = harness.updateMany.mock.calls[0][0] as {
      where: { acceptedAt: null; expiresAt: { gt: Date } };
    };
    // Accepted ones keep their date; already-expired ones keep theirs, so the
    // row still says *when* it lapsed rather than when somebody pressed a button.
    expect(where.acceptedAt).toBeNull();
    expect(where.expiresAt.gt).toBeInstanceOf(Date);
  });

  it('purges what can no longer be used as of its own clock, and says how many', async () => {
    const harness = setup();
    const before = new Date('2026-09-02T10:00:00Z');
    vi.useFakeTimers({ now: before, toFake: ['Date'] });
    try {
      expect(await harness.repository.deleteExpired()).toBe(3);
    } finally {
      vi.useRealTimers();
    }
    expect(harness.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: before } } });
    // And the wrong-code counts (#126) whose window and last reset are both a day gone.
    const [sql, ...values] = harness.swept.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toContain('DELETE FROM "identity"."invitation_code_failures"');
    expect(values).toEqual([new Date('2026-09-01T10:00:00Z'), new Date('2026-09-01T10:00:00Z')]);
  });


  describe('writes that only hold while the invitation is pending', () => {
    function transactional(count: number, accountActive = true) {
      const updateMany = vi.fn(async (..._args: unknown[]) => ({ count }));
      const accountUpdate = vi.fn(async (..._args: unknown[]) => ({ count: accountActive ? 1 : 0 }));
      const userUpdate = vi.fn(async (..._args: unknown[]) => ({ count: 1 }));
      const findUniqueOrThrow = vi.fn(async (..._args: unknown[]) => ({ userId: 'user-1' }));
      // The person's row is taken first: its lock is a raw query on the transaction.
      const lock = vi.fn(async (..._args: unknown[]) => []);
      const owner = vi.fn(async (..._args: unknown[]) => ({
        personId: 'person-1',
        invitedFirstName: 'Karim',
        invitedLastName: 'Benali',
        invitedLocale: 'ar',
      }));
      const tx = {
        // An older resend, out of the hour: dropped when the next one is written.
        invitation: { updateMany, findUniqueOrThrow, findUnique: vi.fn(async () => ({ reissuedAt: [new Date(0)] })) },
        person: { updateMany: userUpdate },
        user: { updateMany: accountUpdate, findUnique: owner, findUniqueOrThrow: owner },
        $queryRaw: lock,
      };
      const prisma = {
        invitation: { updateMany },
        $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx),
      } as unknown as TenantPrismaClient;
      return { updateMany, userUpdate, accountUpdate, lock, repository: new InvitationRepository(prisma) };
    }
    const at = new Date('2026-12-04T10:00:00Z');

    it('accepts and sets the password together, matching a pending invitation only', async () => {
      const { updateMany, userUpdate, accountUpdate, lock, repository } = transactional(1);

      await expect(repository.acceptWithPassword('inv-1', 'token-hash', 'user-1', 'hash', at, 'code-hash')).resolves.toBe(true);

      // The person's row before anything else — the order of a rename and of a deletion.
      const [sql, ...args] = lock.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
      expect(sql.join('?')).toContain('FROM "identity"."people" WHERE "id" = ?::uuid FOR UPDATE');
      expect(args).toEqual(['person-1']);
      expect(lock.mock.invocationCallOrder[0]).toBeLessThan(updateMany.mock.invocationCallOrder[0]!);

      // The token read is the one still on the row: a resend since would not match.
      expect(updateMany.mock.calls[0]?.[0]).toEqual({
        // The code too: still the one checked, still good — spent with the link (#126).
        where: {
          id: 'inv-1',
          tokenHash: 'token-hash',
          userId: 'user-1',
          acceptedAt: null,
          expiresAt: { gt: at },
          codeHash: 'code-hash',
          codeExpiresAt: { gt: at },
        },
        data: { acceptedAt: at, codeHash: null, codeExpiresAt: null },
      });
      // The account's row first, on the condition it is still active: a deactivation is serialised with this.
      expect(accountUpdate).toHaveBeenCalledWith({ where: { id: 'user-1', active: true }, data: { joinedAt: at } });
      expect(accountUpdate.mock.invocationCallOrder[0]).toBeLessThan(userUpdate.mock.invocationCallOrder[0]!);
      // Then the person's password — never over one already chosen.
      expect(userUpdate).toHaveBeenCalledWith({
        where: { accounts: { some: { id: 'user-1', active: true } }, passwordHash: null },
        // A new person takes the name they were invited under, as last set by the company.
        data: { passwordHash: 'hash', lastLoginAt: at, firstName: 'Karim', lastName: 'Benali', locale: 'ar' },
      });
    });

    it('writes no password when the invitation was cancelled or accepted in the meantime', async () => {
      const { userUpdate, repository } = transactional(0);

      await expect(repository.acceptWithPassword('inv-1', 'token-hash', 'user-1', 'hash', at, 'code-hash')).resolves.toBe(false);
      expect(userUpdate).not.toHaveBeenCalled();
    });

    it('opens nothing for an account deactivated during the acceptance — and spends no link', async () => {
      // The transaction rolls back: here, that the call says « not accepted ».
      const { repository, userUpdate } = transactional(1, false);

      await expect(repository.acceptWithPassword('inv-1', 'token-hash', 'user-1', 'hash', at, 'code-hash')).resolves.toBe(false);
      expect(userUpdate).not.toHaveBeenCalled();
    });

    it('never replaces a password the person already has — the link is not spent either', async () => {
      const { repository, userUpdate } = transactional(1);
      userUpdate.mockResolvedValueOnce({ count: 0 });

      await expect(repository.acceptWithPassword('inv-1', 'token-hash', 'user-1', 'hash', at, 'code-hash')).resolves.toBe(false);
    });

    it('reissues a link on a pending invitation only — an accepted one is never reopened', async () => {
      const pending = transactional(1);
      await expect(pending.repository.reissue('inv-1', 'new-hash', at, at, 5)).resolves.toBe('reissued');
      expect(pending.updateMany.mock.calls[0]?.[0]).toEqual({
        // On the resends read: one written meanwhile makes this match nothing.
        where: { id: 'inv-1', acceptedAt: null, expiresAt: { gt: at }, reissuedAt: { equals: [new Date(0)] } },
        // A new link, and no code yet: the old one's code is void, its limits start over (#126).
        data: {
          tokenHash: 'new-hash',
          expiresAt: at,
          codeHash: null,
          codeExpiresAt: null,
          codeAttempts: 0,
          codesSent: 0,
          codeSentAt: [],
          reissuedAt: [at],
        },
      });
      // The person's other live links close in the same transaction.
      expect(pending.updateMany.mock.calls[1]?.[0]).toEqual({
        where: { userId: 'user-1', id: { not: 'inv-1' }, acceptedAt: null, expiresAt: { gt: at } },
        data: { expiresAt: at },
      });

      await expect(transactional(0).repository.reissue('inv-1', 'new-hash', at, at, 5)).resolves.toBe('not-pending');
    });
  });
});
