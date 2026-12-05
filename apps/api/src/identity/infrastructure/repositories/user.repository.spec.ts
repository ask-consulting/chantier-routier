import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalRole, Locale, UserRole } from '@chantia/shared';
import { AccessSync } from '@shared/auth';
import { User } from '../../domain/entities/user.entity';
import { EmailAlreadyUsedException, PersonSharedException } from '../../domain/exceptions/identity.exceptions';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';
import { WorkerAlreadyLinkedException } from '../../domain/exceptions/identity.exceptions';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { UserRepository } from './user.repository';

/**
 * Accounts and their people. An account is read with its person, always from
 * the account (tenant-filtered); writes split what is the account's from what
 * is the person's — and a company never writes a person another company has.
 */

const delegates = () => ({
  user: {
    findUnique: vi.fn(),
    findUniqueOrThrow: vi.fn(),
    updateMany: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  person: { create: vi.fn(), update: vi.fn(), delete: vi.fn() },
});
/** Outside any transaction. */
/** The accounts of a person in every company: the one read the tenant filter must not narrow. */
const prisma = {
  ...delegates(),
  transaction: vi.fn(),
  allAccountIdsOf: vi.fn(),
  lockPerson: vi.fn(),
  accountPage: vi.fn(),
  accountChoicesOf: vi.fn(),
  personIdOfAccount: vi.fn(),
  touchAccountUse: vi.fn(async () => 1),
  asCompany: vi.fn(async (_org: string, work: () => Promise<unknown>) => work()),
};
/** Inside the administrators' lock: its own object, so what runs there can be told apart. */
const locked = delegates();
const access: { [K in keyof AccessSync]: ReturnType<typeof vi.fn> } = {
  fromRole: vi.fn(),
  forget: vi.fn(),
  check: vi.fn(),
  assign: vi.fn(),
  changed: vi.fn(),
  keepingAnAdministrator: vi.fn(),
  assertMayManage: vi.fn(),
};
const repository = new UserRepository(prisma as unknown as IdentityPrismaService, access as unknown as AccessSync);

const user = (role: UserRole, overrides: Partial<Parameters<typeof User.create>[0]> = {}) =>
  User.create({
    id: 'u',
    organizationId: 'org',
    email: 'Chef@Chantia.test',
    firstName: 'Mohamed',
    lastName: 'Ayari',
    role,
    locale: Locale.FRENCH,
    ...overrides,
  });
const row = (role: UserRole, overrides: Record<string, unknown> = {}) => ({
  id: 'u',
  organizationId: 'org',
  personId: 'p',
  role,
  kind: 'staff',
  externalRole: null,
  active: true,
  workerId: null,
  joinedAt: new Date('2026-11-01'),
  lastUsedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  person: {
    id: 'p',
    email: 'chef@chantia.test',
    passwordHash: null,
    firstName: 'Mohamed',
    lastName: 'Ayari',
    locale: 'fr',
    lastLoginAt: null,
  },
  ...overrides,
});

beforeEach(() => {
  vi.resetAllMocks();
  // A plain transaction runs on the client itself; the lock on its own object.
  prisma.transaction.mockImplementation((work: (tx: unknown) => unknown) => work(prisma));
  access.keepingAnAdministrator.mockImplementation((_org: string, write: (tx: unknown) => unknown) => write(locked));
});

describe('reading an account, with its person', () => {
  it('signs in to the usable account used last — never a deactivated one, nor an invitation — in one query', async () => {
    // A person who signs in: they have a password.
    const signsIn = (over: Record<string, unknown>) =>
      row(UserRole.FOREMAN, { ...over, person: { ...row(UserRole.FOREMAN).person, passwordHash: 'scrypt$x' } });
    prisma.user.findMany.mockResolvedValueOnce([
      signsIn({ id: 'off', active: false, lastUsedAt: new Date('2026-12-03') }),
      signsIn({ id: 'invited', joinedAt: null, lastUsedAt: null }),
      signsIn({ id: 'older', lastUsedAt: new Date('2026-11-01') }),
      signsIn({ id: 'latest', lastUsedAt: new Date('2026-12-01') }),
    ]);

    const found = await repository.findSignInAccount(' Chef@Chantia.TEST ');

    expect(found?.id).toBe('latest');
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.user.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { person: { email: 'chef@chantia.test' } },
      orderBy: { createdAt: 'asc' },
    });
  });

  it('with no usable account, takes the person’s first — the answer stays the one of a disabled account', async () => {
    prisma.user.findMany.mockResolvedValueOnce([
      row(UserRole.FOREMAN, { id: 'first', active: false }),
      row(UserRole.FOREMAN, { id: 'invited', joinedAt: null }),
    ]);

    const found = await repository.findSignInAccount('chef@chantia.test');

    expect(found?.id).toBe('first');
    expect(found?.canAuthenticate()).toBe(false);
  });

  it('finds the account of a person by email, whatever its case — starting from the accounts', async () => {
    prisma.user.findFirst.mockResolvedValue(row(UserRole.FOREMAN));

    const found = await repository.findByEmail('  Chef@Chantia.TEST ');

    expect(prisma.user.findFirst.mock.calls[0]?.[0]).toMatchObject({
      where: { person: { email: 'chef@chantia.test' } },
      include: { person: true },
    });
    expect(found).toMatchObject({ id: 'u', personId: 'p', email: 'chef@chantia.test', firstName: 'Mohamed' });
  });

  it('lists a page searched and sorted on what the company may see, then reads its rows in that order', async () => {
    prisma.accountPage.mockResolvedValue({ ids: ['b', 'a'], total: 7 });
    prisma.user.findMany.mockResolvedValue([row(UserRole.FOREMAN, { id: 'a' }), row(UserRole.FOREMAN, { id: 'b' })]);

    const page = await repository.search({
      filters: { search: 'ayari', active: true, role: 'foreman' },
      sort: { field: 'lastName', order: 'desc' },
      page: 2,
      limit: 2,
    });

    // The page in SQL, on the visible names (visibleIdentity): never on a name the company did not type.
    expect(prisma.accountPage).toHaveBeenCalledWith({
      search: 'ayari',
      role: 'foreman',
      active: true,
      sortField: 'lastName',
      sortOrder: 'desc',
      skip: 2,
      take: 2,
    });
    // The rows through the tenant-filtered client, by id — and in the page's order.
    expect(prisma.user.findMany.mock.calls[0]?.[0]).toMatchObject({ where: { id: { in: ['b', 'a'] } } });
    expect(page.items.map((user) => user.id)).toEqual(['b', 'a']);
    expect(page.total).toBe(7);
  });

});

describe('a new account', () => {
  it('creates its person, then the account, together — the email lower-cased — and gives the role’s profile', async () => {
    prisma.user.create.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.save(user(UserRole.FOREMAN));

    expect(prisma.transaction).toHaveBeenCalledTimes(1);
    expect(prisma.person.create.mock.calls[0]?.[0].data).toMatchObject({ id: 'u', email: 'chef@chantia.test' });
    expect(prisma.user.create.mock.calls[0]?.[0].data).toMatchObject({ id: 'u', organizationId: 'org', personId: 'u' });
    expect(prisma.user.create.mock.calls[0]?.[0].data).not.toHaveProperty('email');
    expect(access.fromRole).toHaveBeenCalledWith({ id: 'u', organizationId: 'org', role: UserRole.FOREMAN });
  });

  it('never derives an outside party’s accesses from its role', async () => {
    prisma.user.create.mockResolvedValue(row(UserRole.WORKER, { kind: 'external', externalRole: 'engineer' }));

    await repository.save(user(UserRole.WORKER, { externalRole: ExternalRole.ENGINEER }));

    expect(access.fromRole).not.toHaveBeenCalled();
  });

  it('answers 409 for an email somebody already signs in with', async () => {
    prisma.person.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: { target: ['email'] } }),
    );

    await expect(repository.save(user(UserRole.FOREMAN))).rejects.toBeInstanceOf(EmailAlreadyUsedException);
  });
});

describe('what an administrator changes', () => {
  it('writes the account only if it is still as the change was made on — otherwise refused, the person untouched', async () => {
    const readAt = new Date('2026-12-05T10:00:00.000Z');
    prisma.user.findUnique.mockResolvedValue({ personId: 'p', joinedAt: new Date('2026-11-01') });
    prisma.allAccountIdsOf.mockResolvedValue(['u']);
    // Changed by someone else since: the conditional write matches nothing.
    prisma.user.updateMany.mockResolvedValue({ count: 0 });

    await expect(repository.change('u', { lastName: 'Byron', expectedUpdatedAt: readAt })).rejects.toBeInstanceOf(
      StaleEditException,
    );
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: 'u', updatedAt: readAt }, data: expect.any(Object) });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('renames the person only when no other company has them', async () => {
    prisma.user.findUnique.mockResolvedValue({ personId: 'p' });
    prisma.allAccountIdsOf.mockResolvedValue(['u']);
    prisma.user.update.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.change('u', { firstName: ' Mehdi ' });

    // The person's row taken first, then counted in every company, on the write's transaction.
    expect(prisma.lockPerson).toHaveBeenCalledWith('p', prisma);
    expect(prisma.lockPerson.mock.invocationCallOrder[0]).toBeLessThan(prisma.allAccountIdsOf.mock.invocationCallOrder[0]!);
    expect(prisma.allAccountIdsOf).toHaveBeenCalledWith('p', prisma);
    expect(prisma.user.count).not.toHaveBeenCalled();

    expect(prisma.person.update).toHaveBeenCalledWith({ where: { id: 'p' }, data: { firstName: 'Mehdi', lastName: undefined } });
    expect(prisma.user.update.mock.calls[0]?.[0].data).toEqual({ role: undefined, active: undefined, workerId: undefined });
    expect(access.keepingAnAdministrator).not.toHaveBeenCalled();
  });

  it('renames an invitation under a typed name on the account — never the person, never a refusal that tells', async () => {
    prisma.user.findUnique.mockResolvedValue({ personId: 'p', joinedAt: null, invitedFirstName: 'S.' });
    prisma.user.update.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.change('u', { lastName: ' Zz ' });

    expect(prisma.user.update.mock.calls[0]?.[0].data).toMatchObject({ invitedFirstName: undefined, invitedLastName: 'Zz' });
    expect(prisma.person.update).not.toHaveBeenCalled();
    expect(prisma.allAccountIdsOf).not.toHaveBeenCalled();
  });

  it('never renames a person another company also has — nothing is written', async () => {
    prisma.user.findUnique.mockResolvedValue({ personId: 'p' });
    // Their account in another company: the filtered client would not see it.
    prisma.allAccountIdsOf.mockResolvedValue(['u', 'at-another-company']);

    await expect(repository.change('u', { lastName: 'Autre' })).rejects.toBeInstanceOf(PersonSharedException);
    expect(prisma.person.update).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('writes a role under the lock, on the account re-read there, and gives the new role’s profile there', async () => {
    prisma.user.findUnique.mockResolvedValue({ organizationId: 'org' });
    locked.user.findUnique.mockResolvedValue(row(UserRole.ADMIN));
    locked.user.update.mockResolvedValue(row(UserRole.WORKER));
    const seen: string[] = [];

    await repository.change('u', { role: UserRole.WORKER }, async (current, tx) => {
      seen.push(current.role);
      expect(tx).toBe(locked);
    });

    expect(seen).toEqual([UserRole.ADMIN]);
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(locked.user.update.mock.calls[0]?.[0].data).toEqual({ role: UserRole.WORKER, active: undefined, workerId: undefined });
    // The person is not touched by a change of role.
    expect(locked.person.update).not.toHaveBeenCalled();
    expect(access.fromRole).toHaveBeenCalledWith({ id: 'u', organizationId: 'org', role: UserRole.WORKER }, locked);
  });

  it('writes nothing when the check under the lock refuses', async () => {
    prisma.user.findUnique.mockResolvedValue({ organizationId: 'org' });
    locked.user.findUnique.mockResolvedValue(row(UserRole.ADMIN));

    await expect(
      repository.change('u', { active: false }, async () => {
        throw new Error('administrators only');
      }),
    ).rejects.toThrow('administrators only');
    expect(locked.user.update).not.toHaveBeenCalled();
  });
});

describe('what a person does to themselves', () => {
  it('writes a sign-in, a password or a language to the person, a cleared link to the account — never a role nor an activation', async () => {
    prisma.user.findUnique.mockResolvedValue({ personId: 'p', organizationId: 'org' });
    prisma.user.update.mockResolvedValue(row(UserRole.FOREMAN));
    prisma.user.findUniqueOrThrow.mockResolvedValue(row(UserRole.FOREMAN));
    const at = new Date();

    await repository.update('u', { lastLoginAt: at, passwordHash: 'h', locale: Locale.ARABIC });
    // The sign-in noted on the account without moving its version.
    expect(prisma.touchAccountUse).toHaveBeenCalledWith({ id: 'u', organizationId: 'org' }, at, { tx: prisma });
    expect(prisma.user.update).not.toHaveBeenCalled();
    await repository.update('u', { workerId: null });

    expect(prisma.person.update).toHaveBeenCalledTimes(1);
    expect(prisma.person.update).toHaveBeenCalledWith({
      where: { id: 'p' },
      data: { lastLoginAt: at, passwordHash: 'h', locale: Locale.ARABIC },
    });
    // A cleared worker link is a real change: written as such, its version moving.
    expect(prisma.user.update.mock.calls.map(([call]) => Object.keys(call.data))).toEqual([['workerId']]);
    expect(access.keepingAnAdministrator).not.toHaveBeenCalled();
  });

  it('lists every account of the person — to close every session on a new password', async () => {
    // The person found whatever company asks — not through the filtered client.
    prisma.personIdOfAccount.mockResolvedValue('p');
    prisma.allAccountIdsOf.mockResolvedValue(['u', 'at-another-company']);

    await expect(repository.accountIdsOfPerson('u')).resolves.toEqual(['u', 'at-another-company']);
    expect(prisma.personIdOfAccount).toHaveBeenCalledWith('u');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.allAccountIdsOf).toHaveBeenCalledWith('p');
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
});

describe('deleting an account', () => {
  it('takes the person away with their last account', async () => {
    prisma.user.findUnique.mockResolvedValue({ organizationId: 'org', personId: 'p' });
    prisma.allAccountIdsOf.mockResolvedValue([]);

    await repository.delete('u');

    // The person's row before the account's, then counted in every company, under the lock's transaction.
    expect(prisma.lockPerson).toHaveBeenCalledWith('p', locked);
    expect(prisma.lockPerson.mock.invocationCallOrder[0]).toBeLessThan(locked.user.delete.mock.invocationCallOrder[0]!);
    expect(prisma.allAccountIdsOf).toHaveBeenCalledWith('p', locked);
    expect(locked.user.count).not.toHaveBeenCalled();

    expect(locked.user.delete).toHaveBeenCalledWith({ where: { id: 'u' } });
    expect(access.forget).toHaveBeenCalledWith('u', locked);
    expect(locked.person.delete).toHaveBeenCalledWith({ where: { id: 'p' } });
  });

  it('keeps the person who still works for another company', async () => {
    prisma.user.findUnique.mockResolvedValue({ organizationId: 'org', personId: 'p' });
    prisma.allAccountIdsOf.mockResolvedValue(['at-another-company']);

    await repository.delete('u');

    expect(locked.person.delete).not.toHaveBeenCalled();
  });

  it('answers 409 when the worker already has an account — on creation and on a change', async () => {
    const clash = new Prisma.PrismaClientKnownRequestError('unique', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target: 'uq_app_users_worker_id' },
    });
    prisma.user.create.mockRejectedValueOnce(clash);
    await expect(repository.save(user(UserRole.WORKER))).rejects.toBeInstanceOf(WorkerAlreadyLinkedException);

    // change() reads the account's person in its transaction first.
    prisma.user.findUnique.mockResolvedValue({ personId: 'p' });
    prisma.user.update.mockRejectedValueOnce(clash);
    await expect(repository.change('u', { workerId: 'w-2' })).rejects.toBeInstanceOf(WorkerAlreadyLinkedException);
  });
});

describe('opening another of the person’s accounts (a switch)', () => {
  const choice = { id: 'b', organizationId: 'org-b', organizationName: 'B', role: 'worker', externalRole: null };

  it('opens it in its own company, on the condition it is still usable — and notes its use', async () => {
    prisma.accountChoicesOf.mockResolvedValue([choice]);
    prisma.touchAccountUse.mockResolvedValue(1);
    prisma.user.findUnique.mockResolvedValue(row(UserRole.WORKER, { id: 'b', organizationId: 'org-b' }));
    const at = new Date('2026-12-05');

    await expect(repository.openAccountOfPerson('p', 'b', at)).resolves.toMatchObject({ id: 'b', organizationId: 'org-b' });
    expect(prisma.asCompany.mock.calls[0]?.[0]).toBe('org-b');
    // Only if still usable, and without moving the account's version.
    expect(prisma.touchAccountUse).toHaveBeenCalledWith({ id: 'b', organizationId: 'org-b' }, at, { usableOnly: true });
  });

  it('opens nothing deactivated between the list and the switch', async () => {
    prisma.accountChoicesOf.mockResolvedValue([choice]);
    // Listed as usable; deactivated by its company the instant after.
    prisma.touchAccountUse.mockResolvedValue(0);

    await expect(repository.openAccountOfPerson('p', 'b', new Date())).resolves.toBeNull();
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('opens nothing that is not one of the person’s usable accounts', async () => {
    prisma.accountChoicesOf.mockResolvedValue([choice]);

    await expect(repository.openAccountOfPerson('p', 'someone-else', new Date())).resolves.toBeNull();
    expect(prisma.asCompany).not.toHaveBeenCalled();
  });
});
