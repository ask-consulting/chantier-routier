import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalRole, Locale, UserRole } from '@chantia/shared';
import { AccessSync } from '@shared/auth';
import { User } from '../../domain/entities/user.entity';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';
import { WorkerAlreadyLinkedException } from '../../domain/exceptions/identity.exceptions';
import { UserRepository } from './user.repository';

/**
 * An account's accesses follow its role while the role is how an account is
 * made: a new account, or a new role, gets the role's base profile — any other
 * save leaves the accesses alone, so a profile set by the administrator stays.
 */

const prisma = { user: { findUnique: vi.fn(), create: vi.fn(), upsert: vi.fn(), delete: vi.fn(), update: vi.fn() } };
const access: { [K in keyof AccessSync]: ReturnType<typeof vi.fn> } = {
  fromRole: vi.fn(),
  forget: vi.fn(),
  check: vi.fn(),
  assign: vi.fn(),
  changed: vi.fn(),
  keepingAnAdministrator: vi.fn(),
  assertMayManage: vi.fn(),
};
const repository = new UserRepository(
  prisma as unknown as IdentityPrismaService,
  access as unknown as AccessSync,
);

const user = (role: UserRole) =>
  User.create({
    id: 'u',
    organizationId: 'org',
    email: 'chef@chantia.test',
    firstName: 'Mohamed',
    lastName: 'Ayari',
    role,
    locale: Locale.FRENCH,
  });
const row = (role: UserRole) => ({
  id: 'u',
  organizationId: 'org',
  email: 'chef@chantia.test',
  passwordHash: null,
  firstName: 'Mohamed',
  lastName: 'Ayari',
  role,
  kind: 'staff',
  externalRole: null,
  active: true,
  workerId: null,
  locale: 'fr',
  lastLoginAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
});

beforeEach(() => {
  vi.resetAllMocks();
  // The lock and the count are the access module's (access.spec.ts): here, the
  // write simply runs, inside the « transaction » it is handed.
  access.keepingAnAdministrator.mockImplementation((_org: string, write: (tx: unknown) => unknown) => write(prisma));
});

describe('UserRepository and accesses', () => {
  it('creates a new account with its role’s profile — and nothing else ever goes through save', async () => {
    prisma.user.create.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.save(user(UserRole.FOREMAN));

    expect(prisma.user.create).toHaveBeenCalledTimes(1);
    expect(prisma.user.upsert).not.toHaveBeenCalled();
    expect(access.fromRole).toHaveBeenCalledWith({ id: 'u', organizationId: 'org', role: UserRole.FOREMAN });
    expect(access.keepingAnAdministrator).not.toHaveBeenCalled();
  });

  it('writes a name alone, without the lock: only the fields asked', async () => {
    prisma.user.update.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.change('u', { firstName: ' Mohamed ' });

    expect(prisma.user.update.mock.calls[0]?.[0]).toEqual({
      where: { id: 'u' },
      data: { firstName: 'Mohamed', lastName: undefined, role: undefined, active: undefined, workerId: undefined },
    });
    expect(access.keepingAnAdministrator).not.toHaveBeenCalled();
  });

  it('writes a role or an activation under the lock, re-reading the account there first — all on the transaction', async () => {
    // The transaction is its own object: everything under the lock must go through it.
    const tx = { user: { findUnique: vi.fn(), update: vi.fn() } };
    prisma.user.findUnique.mockResolvedValueOnce({ organizationId: 'org' }); // which company's lock
    // Read before: a foreman. Under the lock: an administrator demoted it meanwhile? No — promoted it.
    tx.user.findUnique.mockResolvedValueOnce(row(UserRole.ADMIN));
    tx.user.update.mockResolvedValue(row(UserRole.WORKER));
    const order: string[] = [];
    access.keepingAnAdministrator.mockImplementation(async (_org: string, write: (tx: unknown) => unknown) => {
      order.push('lock');
      return write(tx);
    });

    await repository.change('u', { role: UserRole.WORKER }, async (current, handed) => {
      order.push(`check ${current.role}`);
      expect(handed).toBe(tx);
    });

    expect(order).toEqual(['lock', 'check admin']);
    expect(access.keepingAnAdministrator).toHaveBeenCalledWith('org', expect.any(Function));
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(tx.user.update).toHaveBeenCalledTimes(1);
    // The role changed from what the account was under the lock: its base profile follows, in the transaction.
    expect(access.fromRole).toHaveBeenCalledWith({ id: 'u', organizationId: 'org', role: UserRole.WORKER }, tx);
  });

  it('decides on the account as it is under the lock, not as it was read before', async () => {
    const tx = { user: { findUnique: vi.fn(), update: vi.fn() } };
    prisma.user.findUnique.mockResolvedValueOnce({ organizationId: 'org' });
    // Deactivated by an administrator between the handler's read and this write.
    tx.user.findUnique.mockResolvedValueOnce({ ...row(UserRole.FOREMAN), active: false });
    access.keepingAnAdministrator.mockImplementation(async (_org: string, write: (tx: unknown) => unknown) => write(tx));
    const seen: boolean[] = [];

    await expect(
      repository.change('u', { active: true }, async (current) => {
        seen.push(current.active);
        throw new Error('own activation');
      }),
    ).rejects.toThrow('own activation');
    expect(seen).toEqual([false]);
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  it('never writes a password, a language or a sign-in, and a role or activation only when asked', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ organizationId: 'org' }).mockResolvedValueOnce(row(UserRole.FOREMAN));
    prisma.user.update.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.change('u', { lastName: 'Ayari' });
    await repository.change('u', { active: false });

    for (const [call] of prisma.user.update.mock.calls) {
      expect(call.data).not.toHaveProperty('passwordHash');
      expect(call.data).not.toHaveProperty('locale');
      expect(call.data).not.toHaveProperty('lastLoginAt');
    }
    expect(prisma.user.update.mock.calls[0]?.[0].data).toMatchObject({ role: undefined, active: undefined });
    expect(prisma.user.update.mock.calls[1]?.[0].data).toMatchObject({ role: undefined, active: false });
    // Activation alone keeps the role, so no base profile is given.
    expect(access.fromRole).not.toHaveBeenCalled();
  });

  it('writes nothing when the check under the lock refuses', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ organizationId: 'org' }).mockResolvedValueOnce(row(UserRole.ADMIN));

    await expect(
      repository.change('u', { active: false }, async () => {
        throw new Error('administrators only');
      }),
    ).rejects.toThrow('administrators only');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('never derives an outside party’s accesses from its role', async () => {
    prisma.user.create.mockResolvedValue({ ...row(UserRole.WORKER), kind: 'external', externalRole: 'engineer' });

    await repository.save(
      User.create({
        id: 'u',
        organizationId: 'org',
        email: 'moe@bureau.tn',
        firstName: 'Sana',
        lastName: 'Mejri',
        externalRole: ExternalRole.ENGINEER,
      }),
    );

    expect(access.fromRole).not.toHaveBeenCalled();
    expect(prisma.user.create.mock.calls[0]?.[0].data).toMatchObject({ kind: 'external', externalRole: 'engineer' });
  });

  it('forgets the accesses of a deleted account', async () => {
    prisma.user.findUnique.mockResolvedValue({ organizationId: 'org' });

    await repository.delete('u');

    expect(access.keepingAnAdministrator).toHaveBeenCalledWith('org', expect.any(Function));
    expect(prisma.user.delete).toHaveBeenCalledWith({ where: { id: 'u' } });
    expect(access.forget).toHaveBeenCalledWith('u', prisma);
  });

  it('writes a sign-in, a password, a language or a cleared link alone — never activation nor role', async () => {
    prisma.user.update.mockResolvedValue(row(UserRole.FOREMAN));
    const at = new Date();

    for (const changes of [{ lastLoginAt: at }, { passwordHash: 'h' }, { locale: Locale.ARABIC }, { workerId: null }] as const) {
      await repository.update('u', changes);
    }

    for (const [call] of prisma.user.update.mock.calls) {
      const written = Object.entries(call.data).filter(([, value]) => value !== undefined).map(([key]) => key);
      expect(written.every((key) => ['lastLoginAt', 'passwordHash', 'locale', 'workerId'].includes(key))).toBe(true);
      expect(call.data).not.toHaveProperty('active');
      expect(call.data).not.toHaveProperty('role');
    }
    expect(access.keepingAnAdministrator).not.toHaveBeenCalled();
    expect(access.fromRole).not.toHaveBeenCalled();
  });

  it('answers 409 when the worker already has an account — on creation and on a change', async () => {
    const clash = new Prisma.PrismaClientKnownRequestError('unique', {
      code: 'P2002',
      clientVersion: 'test',
      meta: { target: 'uq_app_users_worker_id' },
    });
    prisma.user.create.mockRejectedValueOnce(clash);
    await expect(repository.save(user(UserRole.WORKER))).rejects.toBeInstanceOf(WorkerAlreadyLinkedException);

    prisma.user.update.mockRejectedValueOnce(clash);
    await expect(repository.change('u', { workerId: 'w-2' })).rejects.toBeInstanceOf(WorkerAlreadyLinkedException);
  });
});
