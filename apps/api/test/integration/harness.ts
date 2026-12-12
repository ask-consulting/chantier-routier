import { randomUUID } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { UserRole } from '@chantia/shared';
import { User } from '../../src/identity/domain/entities/user.entity';
import { IdentityPrismaService } from '../../src/identity/infrastructure/persistence/identity-prisma.service';
import { InvitationRepository } from '../../src/identity/infrastructure/repositories/invitation.repository';
import { UserRepository } from '../../src/identity/infrastructure/repositories/user.repository';
import { AccessService } from '../../src/app/access/application/access.service';
import { AccessRepository } from '../../src/app/access/infrastructure/access.repository';
import { buildTenantPrismaClient } from '../../src/app/shared/prisma/tenant-prisma.client';
import { USABLE_ACCOUNT } from '../../src/app/shared/accounts/usable-account';
import { TenantContext } from '../../src/app/shared/tenant/tenant-context';

/**
 * A password the policy takes whatever address is drawn. It refuses one that
 * holds a group of the address, its digits read as letters: a553 is « asse ».
 * Here no four characters in a row could be read in a UUID.
 */
export const STRONG_PASSWORD = 'Un-Long-Mur-Rouge-42!';

/**
 * The real repositories and the real access service, on one real client, the
 * way the application wires them — only nothing of HTTP. Each test makes its
 * own company: the database is shared by the whole suite, and thrown away.
 */
export function harness() {
  const base = new PrismaClient();
  const tenant = new TenantContext();
  const prisma = buildTenantPrismaClient(base, tenant, { enabled: true });
  const accessRepository = new AccessRepository(prisma);
  const access = new AccessService(accessRepository);
  const identity = new IdentityPrismaService(prisma, tenant);
  const users = new UserRepository(identity, access);
  const invitations = new InvitationRepository(prisma);

  /** Runs `work` as a request of that company would: in its own tenant context. */
  const as = <T>(organizationId: string, work: () => Promise<T>): Promise<T> =>
    tenant.run(() => {
      tenant.set(organizationId);
      return work();
    });

  /** A company, and accounts in it — through the real repository, so each gets its role's base profile. */
  async function company(accounts: { role: UserRole; password?: boolean; active?: boolean }[]) {
    const organizationId = randomUUID();
    await base.organization.create({ data: { id: organizationId, name: `Test ${organizationId.slice(0, 8)}` } });
    const created: User[] = [];
    for (const [index, account] of accounts.entries()) {
      created.push(
        await as(organizationId, () =>
          users.save(
            User.create({
              id: randomUUID(),
              organizationId,
              email: `${organizationId.slice(0, 8)}-${index}@int.test`,
              passwordHash: account.password === false ? null : 'scrypt$test',
              firstName: 'Test',
              lastName: `${index}`,
              role: account.role,
              active: account.active ?? true,
              // A password means the account was accepted; none, an invitation.
              joinedAt: account.password === false ? null : new Date(),
            }),
          ),
        ),
      );
    }
    return { organizationId, accounts: created };
  }

  /** Active accounts able to sign in, holding the administrator's profile — the rule's own count. */
  async function activeAdministrators(organizationId: string): Promise<string[]> {
    const holders = await base.userAccess.findMany({
      where: { organizationId, profile: { isAdmin: true } },
      select: { userId: true },
    });
    const rows = await base.user.findMany({
      where: { organizationId, kind: 'staff', ...USABLE_ACCOUNT, id: { in: holders.map((h) => h.userId) } },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /** An invitation sent a code (#126): its stored hash, here a plain marker, good for 15 minutes. */
  async function withCode(invitationId: string): Promise<string> {
    const codeHash = `code-${invitationId}`;
    await base.invitation.update({
      where: { id: invitationId },
      data: { codeHash, codeExpiresAt: new Date(Date.now() + 900_000), codeAttempts: 0 },
    });
    return codeHash;
  }

  return { base, prisma, tenant, access, users, invitations, as, company, activeAdministrators, withCode };
}

/**
 * Starts several tasks at the same instant: each waits on one gate, opened
 * once all are waiting — so a `Promise.all` cannot run them one after the other
 * by chance, and a race the code must survive really happens.
 */
export async function atOnce<T>(tasks: (() => Promise<T>)[]): Promise<PromiseSettledResult<T>[]> {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (open = resolve));
  let waiting = 0;
  const started = tasks.map(async (task) => {
    waiting += 1;
    if (waiting === tasks.length) {
      setImmediate(open);
    }
    await gate;
    return task();
  });
  return Promise.allSettled(started);
}

/**
 * Two requests let in one after the other, `first` ahead: both wait for the
 * row `hold` locks, which this keeps until it sees the two of them wait. Only
 * who waits for this very lock is counted — directly, or behind the one that
 * does — never another spec's, nor another session's on the same database.
 */
export async function inTurn<A, B>(base: PrismaClient, hold: Prisma.Sql, first: () => PromiseLike<A>, second: () => PromiseLike<B>): Promise<[A, B]> {
  const settle: { sent?: Promise<[A, B]> } = {};
  await base.$transaction(
    async (tx) => {
      await tx.$queryRaw(hold);
      const [{ pid }] = await tx.$queryRaw<[{ pid: number }]>`SELECT pg_backend_pid() AS pid`;
      const waiting = async (count: number) => {
        const until = Date.now() + 5_000;
        for (;;) {
          const [{ n }] = await base.$queryRaw<[{ n: number }]>`
            WITH RECURSIVE "behind" AS (
              SELECT ${pid}::int AS "pid"
              UNION
              SELECT a."pid" FROM pg_stat_activity a JOIN "behind" b ON b."pid" = ANY(pg_blocking_pids(a."pid"))
            )
            SELECT count(*)::int - 1 AS "n" FROM "behind"`;
          if (n >= count) {
            return;
          }
          if (Date.now() > until) {
            throw new Error(`${n} of ${count} requests wait for the row held`);
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      };
      const one = Promise.resolve(first());
      await waiting(1);
      const two = Promise.resolve(second());
      await waiting(2);
      settle.sent = Promise.all([one, two]);
    },
    { timeout: 15_000 },
  );
  return settle.sent!;
}

/** How many times each race is run: once proves little. */
export const ROUNDS = 10;

/**
 * What an answer says, without what is drawn at random in it: ids, the short
 * codes the specs make from them (a worksite's `RN-350a9e`, a profile's
 * `p-350a9ec2` — those two alone: `DT-350500` is an amount), digests, and the
 * time of an instant — its day stays. To look for an amount that must not be there: « 350 » in the
 * whole text is found in an id one run out of a few hundred.
 */
export function saidIn(answer: unknown): string {
  return (typeof answer === 'string' ? answer : JSON.stringify(answer))
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>')
    .replace(/\b[0-9a-f]{64}\b/g, '<digest>')
    .replace(/\bRN-[0-9a-f]{6}\b/g, 'RN-<code>')
    .replace(/\bp-[0-9a-f]{8}\b/g, 'p-<code>')
    .replace(/(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '$1T<time>');
}
