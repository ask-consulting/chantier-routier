import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalRole, Locale, UserRole } from '@chantia/shared';
import { AccessSync } from '@shared/auth';
import { User } from '../../domain/entities/user.entity';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';
import { UserRepository } from './user.repository';

/**
 * An account's accesses follow its role while the role is how an account is
 * made: a new account, or a new role, gets the role's base profile — any other
 * save leaves the accesses alone, so a profile set by the administrator stays.
 */

const prisma = { user: { findUnique: vi.fn(), upsert: vi.fn(), delete: vi.fn(), update: vi.fn() } };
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
  it('gives a new account its role’s profile', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.upsert.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.save(user(UserRole.FOREMAN));

    expect(access.fromRole).toHaveBeenCalledWith({ id: 'u', organizationId: 'org', role: UserRole.FOREMAN }, undefined);
    // A new account takes no administrator away: no lock.
    expect(access.keepingAnAdministrator).not.toHaveBeenCalled();
  });

  it('gives a new role its profile', async () => {
    prisma.user.findUnique.mockResolvedValue({ role: UserRole.WORKER, active: true });
    prisma.user.upsert.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.save(user(UserRole.FOREMAN));

    // The account and its new profile, together, under the administrators' lock.
    expect(access.keepingAnAdministrator).toHaveBeenCalledWith('org', expect.any(Function));
    expect(access.fromRole).toHaveBeenCalledWith(expect.objectContaining({ role: UserRole.FOREMAN }), prisma);
  });

  it('writes a change of activation under the administrators’ lock too', async () => {
    prisma.user.findUnique.mockResolvedValue({ role: UserRole.ADMIN, active: true });
    prisma.user.upsert.mockResolvedValue({ ...row(UserRole.ADMIN), active: false });

    await repository.save(user(UserRole.ADMIN).withProfile({ active: false }));

    expect(access.keepingAnAdministrator).toHaveBeenCalledTimes(1);
    expect(access.fromRole).not.toHaveBeenCalled();
  });

  it('refuses the whole save when the lock refuses it', async () => {
    prisma.user.findUnique.mockResolvedValue({ role: UserRole.ADMIN, active: true });
    access.keepingAnAdministrator.mockRejectedValueOnce(new Error('last administrator'));

    await expect(repository.save(user(UserRole.WORKER))).rejects.toThrow('last administrator');
  });

  it('never derives an outside party’s accesses from its role', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.upsert.mockResolvedValue({ ...row(UserRole.WORKER), kind: 'external', externalRole: 'engineer' });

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
    expect(prisma.user.upsert.mock.calls[0]?.[0].create).toMatchObject({ kind: 'external', externalRole: 'engineer' });
  });

  it('leaves the accesses alone when the role stays', async () => {
    prisma.user.findUnique.mockResolvedValue({ role: UserRole.FOREMAN, active: true });
    prisma.user.upsert.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.save(user(UserRole.FOREMAN));

    expect(access.fromRole).not.toHaveBeenCalled();
    expect(access.keepingAnAdministrator).not.toHaveBeenCalled();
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
});
