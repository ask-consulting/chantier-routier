import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Locale, UserRole } from '@chantia/shared';
import { AccessSync } from '@shared/auth';
import { User } from '../../domain/entities/user.entity';
import { IdentityPrismaService } from '../persistence/identity-prisma.service';
import { UserRepository } from './user.repository';

/**
 * An account's accesses follow its role while the role is how an account is
 * made: a new account, or a new role, gets the role's base profile — any other
 * save leaves the accesses alone, so a profile set by the administrator stays.
 */

const prisma = { user: { findUnique: vi.fn(), upsert: vi.fn(), delete: vi.fn() } };
const access: { [K in keyof AccessSync]: ReturnType<typeof vi.fn> } = {
  fromRole: vi.fn(),
  forget: vi.fn(),
  check: vi.fn(),
  assign: vi.fn(),
  changed: vi.fn(),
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

beforeEach(() => vi.resetAllMocks());

describe('UserRepository and accesses', () => {
  it('gives a new account its role’s profile', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.upsert.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.save(user(UserRole.FOREMAN));

    expect(access.fromRole).toHaveBeenCalledWith({ id: 'u', organizationId: 'org', role: UserRole.FOREMAN });
  });

  it('gives a new role its profile', async () => {
    prisma.user.findUnique.mockResolvedValue({ role: UserRole.WORKER });
    prisma.user.upsert.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.save(user(UserRole.FOREMAN));

    expect(access.fromRole).toHaveBeenCalledTimes(1);
  });

  it('leaves the accesses alone when the role stays', async () => {
    prisma.user.findUnique.mockResolvedValue({ role: UserRole.FOREMAN });
    prisma.user.upsert.mockResolvedValue(row(UserRole.FOREMAN));

    await repository.save(user(UserRole.FOREMAN));

    expect(access.fromRole).not.toHaveBeenCalled();
  });

  it('forgets the accesses of a deleted account', async () => {
    await repository.delete('u');
    expect(access.forget).toHaveBeenCalledWith('u');
  });
});
