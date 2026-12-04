import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseGrant, IAccessGrant, Permission, UserRole } from '@chantia/shared';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { AccessService } from './application/access.service';
import { AccessRepositoryPort } from './domain/access-repository.port';
import { AccessRepository } from './infrastructure/access.repository';
import { AccessController } from './presentation/access.controller';

/**
 * Profiles and accesses.
 *
 *   1. **A grant is what the accesses say**: the administrator's profile holds
 *      every permission, a permission the code no longer knows grants nothing.
 *   2. **A role change keeps the worksites** the account worked on.
 *   3. **The cache forgets at once** when accesses change.
 */

const tx = { userAccess: { findMany: vi.fn(), deleteMany: vi.fn(), create: vi.fn() } };
const prisma = {
  userAccess: { findMany: vi.fn(), deleteMany: vi.fn() },
  accessProfile: { findMany: vi.fn(), createMany: vi.fn(), findFirstOrThrow: vi.fn() },
  $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
};
const repository = new AccessRepository(prisma as unknown as TenantPrismaClient);

beforeEach(() => vi.resetAllMocks());

describe('AccessRepository', () => {
  it('reads a grant from the accesses — every permission for the administrator', async () => {
    prisma.userAccess.findMany.mockResolvedValue([
      {
        allWorksites: true,
        profile: { isAdmin: true, permissions: [] },
        worksites: [],
      },
      {
        allWorksites: false,
        profile: { isAdmin: false, permissions: ['worksite:read', 'retired:permission'] },
        worksites: [{ worksiteId: 'A' }],
      },
    ]);

    const grant = await repository.loadGrant('u');

    expect(grant.accesses[0]?.permissions).toEqual(Object.values(Permission));
    expect(grant.accesses[1]).toEqual({
      permissions: [Permission.WORKSITE_READ],
      allWorksites: false,
      worksiteIds: ['A'],
    });
    expect(prisma.userAccess.findMany.mock.calls[0]?.[0].where).toEqual({ userId: 'u' });
  });

  it('lists the profiles, the administrator’s first', async () => {
    prisma.accessProfile.findMany.mockResolvedValue([
      {
        id: 'p',
        name: 'Secrétaire',
        description: null,
        permissions: ['client:manage'],
        isAdmin: false,
        baseKey: null,
      },
    ]);

    await expect(repository.listProfiles()).resolves.toEqual([
      {
        id: 'p',
        name: 'Secrétaire',
        description: null,
        permissions: [Permission.CLIENT_MANAGE],
        isAdmin: false,
        baseKey: null,
      },
    ]);
    expect(prisma.accessProfile.findMany.mock.calls[0]?.[0].orderBy).toEqual([
      { isAdmin: 'desc' },
      { name: 'asc' },
    ]);
  });

  it('gives a new role its base profile, keeping the worksites the account had', async () => {
    prisma.accessProfile.findFirstOrThrow.mockResolvedValue({ id: 'worker-profile' });
    tx.userAccess.findMany.mockResolvedValue([
      { worksites: [{ worksiteId: 'A' }, { worksiteId: 'B' }] },
      { worksites: [{ worksiteId: 'A' }] },
    ]);

    await repository.syncFromRole({ id: 'u', organizationId: 'org', role: UserRole.WORKER });

    // The base profiles exist first — a company registered after the migration.
    expect(prisma.accessProfile.createMany.mock.calls[0]?.[0]).toMatchObject({ skipDuplicates: true });
    expect(prisma.accessProfile.createMany.mock.calls[0]?.[0].data).toHaveLength(4);
    expect(prisma.accessProfile.findFirstOrThrow).toHaveBeenCalledWith({
      where: { organizationId: 'org', baseKey: UserRole.WORKER },
    });
    expect(tx.userAccess.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u' } });
    expect(tx.userAccess.create).toHaveBeenCalledWith({
      data: {
        organizationId: 'org',
        userId: 'u',
        profileId: 'worker-profile',
        allWorksites: false,
        worksites: {
          create: [
            { organizationId: 'org', worksiteId: 'A' },
            { organizationId: 'org', worksiteId: 'B' },
          ],
        },
      },
    });
  });

  it('gives an administrator every worksite', async () => {
    prisma.accessProfile.findFirstOrThrow.mockResolvedValue({ id: 'admin-profile' });
    tx.userAccess.findMany.mockResolvedValue([]);

    await repository.syncFromRole({ id: 'u', organizationId: 'org', role: UserRole.ADMIN });

    expect(tx.userAccess.create.mock.calls[0]?.[0].data).toMatchObject({
      profileId: 'admin-profile',
      allWorksites: true,
      worksites: undefined,
    });
  });

  it('forgets every access of an account', async () => {
    await repository.forget('u');
    expect(prisma.userAccess.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u' } });
  });
});

describe('AccessService', () => {
  const store: { [K in keyof AccessRepositoryPort]: ReturnType<typeof vi.fn> } = {
    loadGrant: vi.fn(),
    listProfiles: vi.fn(),
    syncFromRole: vi.fn(),
    forget: vi.fn(),
  };
  const grant = baseGrant(UserRole.FOREMAN, ['A']);

  it('keeps a grant a moment, and forgets it when accesses change', async () => {
    const service = new AccessService(store as unknown as AccessRepositoryPort);
    store.loadGrant.mockResolvedValue(grant);

    await service.grantFor('u');
    await service.grantFor('u');
    expect(store.loadGrant).toHaveBeenCalledTimes(1);

    await service.fromRole({ id: 'u', organizationId: 'org', role: UserRole.WORKER });
    await service.grantFor('u');
    expect(store.loadGrant).toHaveBeenCalledTimes(2);

    await service.forget('u');
    await service.grantFor('u');
    expect(store.loadGrant).toHaveBeenCalledTimes(3);
    expect(store.forget).toHaveBeenCalledWith('u');
  });

  it('reads it again once it is old', async () => {
    vi.useFakeTimers();
    const service = new AccessService(store as unknown as AccessRepositoryPort);
    store.loadGrant.mockResolvedValue(grant);

    await service.grantFor('u');
    vi.advanceTimersByTime(31_000);
    await service.grantFor('u');

    expect(store.loadGrant).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('lists the profiles from the store', async () => {
    const service = new AccessService(store as unknown as AccessRepositoryPort);
    store.listProfiles.mockResolvedValue([]);
    await expect(service.listProfiles()).resolves.toEqual([]);
  });
});

describe('AccessController', () => {
  it('lists the profiles, and tells the caller what they may do', async () => {
    const service = { listProfiles: vi.fn().mockResolvedValue([]) };
    const controller = new AccessController(service as unknown as AccessService);
    const grant: IAccessGrant = baseGrant(UserRole.WORKER, ['A']);

    await expect(controller.listProfiles()).resolves.toEqual([]);
    expect(controller.mine(grant)).toEqual({
      ...grant,
      permissions: [Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD],
    });
  });
});
