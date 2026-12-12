import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalRole, IAccessGrant, Permission, UserRole, baseGrant } from '@chantia/shared';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { AccessService, mergeAccesses } from './application/access.service';
import { AccessRepositoryPort } from './domain/access-repository.port';
import {
  AccessWithoutWorksiteException,
  AdminProfileLockedException,
  AdministratorsOnlyException,
  BeyondExternalBoundaryException,
  CallerNoLongerActiveException,
  CompanyWideProfileException,
  LastAdministratorException,
  OwnAccessException,
  OwnProfileException,
  ProfileInUseException,
  ProfileNameTakenException,
  UnknownProfileException,
  UnknownWorksiteException,
} from './domain/access.exceptions';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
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

const tx = {
  userAccess: { findMany: vi.fn(), deleteMany: vi.fn(), create: vi.fn(), upsert: vi.fn() },
  accessProfile: { createMany: vi.fn(), findFirstOrThrow: vi.fn() },
  user: { count: vi.fn() },
  $executeRaw: vi.fn(),
};
const prisma = {
  userAccess: { findMany: vi.fn(), deleteMany: vi.fn(), count: vi.fn() },
  accessProfile: {
    findMany: vi.fn(),
    createMany: vi.fn(),
    findFirstOrThrow: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  worksite: { findMany: vi.fn() },
  user: { count: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
};
const repository = new AccessRepository(prisma as unknown as TenantPrismaClient);

beforeEach(() => vi.resetAllMocks());

describe('AccessRepository', () => {
  it('counts only staff as administrators — an outside party never is one, whatever a row says', async () => {
    prisma.user.count.mockResolvedValue(0);
    prisma.userAccess.count.mockResolvedValue(1);

    await expect(repository.holdsAdministratorProfile('moe')).resolves.toBe(false);
    expect(prisma.user.count.mock.calls[0]?.[0]).toEqual({ where: { id: 'moe', kind: 'staff' } });
    // Not even asked about the profile.
    expect(prisma.userAccess.count).not.toHaveBeenCalled();
  });

  it('reads a grant from the accesses — every permission for the administrator', async () => {
    prisma.userAccess.findMany.mockResolvedValue([
      {
        allWorksites: true,
        profile: { isAdmin: true, permissions: [] },
        worksites: [],
      },
      {
        allWorksites: false,
        profile: { isAdmin: false, name: 'Lecteur', permissions: ['worksite:read', 'retired:permission'] },
        worksites: [{ worksiteId: 'A' }],
      },
    ]);
    prisma.user.findFirst.mockResolvedValue({ active: true, joinedAt: new Date('2026-11-01'), person: { passwordHash: 'scrypt$x' } });

    const { active, grant } = await repository.loadStanding('u');

    expect(active).toBe(true);
    expect(grant.accesses[0]?.permissions).toEqual(Object.values(Permission));
    expect(grant.accesses[1]).toEqual({
      permissions: [Permission.WORKSITE_READ],
      allWorksites: false,
      worksiteIds: ['A'],
      profileName: 'Lecteur',
    });
    expect(prisma.userAccess.findMany.mock.calls[0]?.[0].where).toEqual({ userId: 'u' });
  });

  it('cuts an outside party’s grant to the boundary, whatever is stored', async () => {
    prisma.userAccess.findMany.mockResolvedValue([
      { allWorksites: true, profile: { isAdmin: true, permissions: [] }, worksites: [] },
      {
        allWorksites: false,
        profile: { isAdmin: false, name: 'MOE', permissions: ['worksite:read', 'budget:read'] },
        worksites: [{ worksiteId: 'A' }],
      },
    ]);
    prisma.user.findFirst.mockResolvedValue({ active: true, kind: 'external', joinedAt: new Date('2026-11-01'), person: { passwordHash: 'scrypt$x' } });

    await expect(repository.loadStanding('u')).resolves.toEqual({
      active: true,
      external: true,
      externalRole: null,
      grant: { accesses: [{ permissions: [Permission.WORKSITE_READ], allWorksites: false, worksiteIds: ['A'], profileName: 'MOE' }] },
    });
  });

  it.each([
    [ExternalRole.ENGINEER, [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN]],
    [ExternalRole.LABORATORY, [Permission.WORKSITE_READ]],
  ])('cuts an outside party’s grant to its own role’s boundary — %s', async (role, kept) => {
    prisma.userAccess.findMany.mockResolvedValue([
      {
        allWorksites: false,
        profile: { isAdmin: false, name: 'MOE', permissions: ['worksite:read', 'measurement:read', 'measurement:sign', 'budget:read'] },
        worksites: [{ worksiteId: 'A' }],
      },
    ]);
    prisma.user.findFirst.mockResolvedValue({
      active: true,
      kind: 'external',
      externalRole: role,
      joinedAt: new Date('2026-11-01'),
      person: { passwordHash: 'scrypt$x' },
    });

    await expect(repository.loadStanding('u')).resolves.toEqual({
      active: true,
      external: true,
      externalRole: role,
      grant: { accesses: [{ permissions: kept, allWorksites: false, worksiteIds: ['A'], profileName: 'MOE' }] },
    });
  });

  it('drops what changes the company from an access on a list of worksites, whatever its profile says', async () => {
    prisma.userAccess.findMany.mockResolvedValue([
      { allWorksites: false, profile: { isAdmin: true, name: 'Administrateur', permissions: [] }, worksites: [{ worksiteId: 'A' }] },
      {
        allWorksites: true,
        profile: { isAdmin: false, name: 'RH', permissions: ['worker:manage', 'worker:read'] },
        worksites: [],
      },
      // The company's library of plans, given on a list: dropped like any privilege.
      {
        allWorksites: false,
        profile: { isAdmin: false, name: 'Plans', permissions: ['plan:manage', 'plan:read', 'worksite:read'] },
        worksites: [{ worksiteId: 'B' }],
      },
      // The pay of every worksite, given on a list: dropped, read as it is (docs/21).
      {
        allWorksites: false,
        profile: { isAdmin: false, name: 'Paie', permissions: ['payroll:read', 'payroll:manage', 'budget:read', 'worksite:read'] },
        worksites: [{ worksiteId: 'C' }],
      },
    ]);
    prisma.user.findFirst.mockResolvedValue({ active: true, joinedAt: new Date('2026-11-01'), person: { passwordHash: 'scrypt$x' } });

    const { grant } = await repository.loadStanding('u');

    const [onList, everywhere, plans, pay] = grant.accesses;
    expect(plans?.permissions).toEqual([Permission.WORKSITE_READ, Permission.PLAN_READ]);
    expect(pay?.permissions).toEqual([Permission.WORKSITE_READ, Permission.BUDGET_READ]);
    expect(onList?.permissions).not.toContain(Permission.PAYROLL_READ);
    expect(onList?.permissions).not.toContain(Permission.USER_MANAGE);
    expect(onList?.permissions).not.toContain(Permission.ORGANIZATION_MANAGE);
    expect(onList?.permissions).toContain(Permission.WORKSITE_READ);
    expect(everywhere?.permissions).toContain(Permission.WORKER_MANAGE);
  });

  it.each([
    ['deactivated', { active: false, joinedAt: new Date('2026-11-01'), person: { passwordHash: 'scrypt$x' } }],
    ['an invitation not yet accepted — even of a person who signs in elsewhere', { active: true, kind: 'staff', joinedAt: null, person: { passwordHash: 'scrypt$x' } }],
    ['of a person with no password', { active: true, kind: 'staff', joinedAt: new Date('2026-11-01'), person: { passwordHash: null } }],
    ['gone — deleted, or of another company: the tenant filter hides it', null],
  ])('gives an account that is %s no standing, and no grant, whatever accesses remain', async (_label, row) => {
    prisma.userAccess.findMany.mockResolvedValue([
      { allWorksites: true, profile: { isAdmin: true, permissions: [] }, worksites: [] },
    ]);
    prisma.user.findFirst.mockResolvedValue(row);

    await expect(repository.loadStanding('u')).resolves.toEqual({ active: false, grant: { accesses: [] }, external: false, externalRole: null });
    expect(prisma.user.findFirst.mock.calls[0]?.[0]).toEqual({
      where: { id: 'u' },
      select: { active: true, kind: true, externalRole: true, joinedAt: true, person: { select: { passwordHash: true } } },
    });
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
        accesses: [{ userId: 'a' }, { userId: 'a' }, { userId: 'b' }],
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
        userCount: 2,
      },
    ]);
    expect(prisma.accessProfile.findMany.mock.calls[0]?.[0].orderBy).toEqual([
      { isAdmin: 'desc' },
      { name: 'asc' },
    ]);
  });

  it('gives a new role its base profile, keeping the worksites the account had', async () => {
    tx.accessProfile.findFirstOrThrow.mockResolvedValue({ id: 'foreman-profile' });
    tx.userAccess.findMany.mockResolvedValue([
      { worksites: [{ worksiteId: 'A' }, { worksiteId: 'B' }] },
      { worksites: [{ worksiteId: 'A' }] },
    ]);

    await repository.syncFromRole({ id: 'u', organizationId: 'org', role: UserRole.FOREMAN });

    // The base profiles exist first — a company registered after the migration —
    // all of it on the transaction's one connection.
    expect(tx.accessProfile.createMany.mock.calls[0]?.[0]).toMatchObject({ skipDuplicates: true });
    expect(tx.accessProfile.createMany.mock.calls[0]?.[0].data).toHaveLength(3);
    expect(tx.accessProfile.findFirstOrThrow).toHaveBeenCalledWith({
      where: { organizationId: 'org', baseKey: UserRole.FOREMAN },
    });
    expect(tx.userAccess.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u' } });
    expect(tx.userAccess.create).toHaveBeenCalledWith({
      data: {
        organizationId: 'org',
        userId: 'u',
        profileId: 'foreman-profile',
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

  it('gives worker no access from its role — no Ouvrier profile, never another one in its place', async () => {
    tx.userAccess.findMany.mockResolvedValue([{ worksites: [{ worksiteId: 'A' }] }]);

    await repository.syncFromRole({ id: 'u', organizationId: 'org', role: UserRole.WORKER });

    // New companies get the three base profiles only.
    expect(tx.accessProfile.createMany.mock.calls[0]?.[0].data.map((profile: { baseKey: string }) => profile.baseKey)).toEqual([
      UserRole.ADMIN,
      UserRole.SITE_MANAGER,
      UserRole.FOREMAN,
    ]);
    expect(tx.accessProfile.findFirstOrThrow).not.toHaveBeenCalled();
    expect(tx.userAccess.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u' } });
    expect(tx.userAccess.create).not.toHaveBeenCalled();
  });

  it('gives an administrator every worksite', async () => {
    tx.accessProfile.findFirstOrThrow.mockResolvedValue({ id: 'admin-profile' });
    tx.userAccess.findMany.mockResolvedValue([]);

    await repository.syncFromRole({ id: 'u', organizationId: 'org', role: UserRole.ADMIN });

    expect(tx.userAccess.create.mock.calls[0]?.[0].data).toMatchObject({
      profileId: 'admin-profile',
      allWorksites: true,
      worksites: undefined,
    });
  });

  it('writes profiles with known permissions only, in the catalogue’s order', async () => {
    const row = {
      id: 'p',
      name: 'Secrétaire',
      description: null,
      permissions: ['client:read'],
      isAdmin: false,
      baseKey: null,
      accesses: [],
    };
    prisma.accessProfile.create.mockResolvedValue(row);
    prisma.accessProfile.update.mockResolvedValue(row);
    prisma.accessProfile.findFirst.mockResolvedValueOnce(row).mockResolvedValueOnce(null);
    const data = { name: 'Secrétaire', permissions: [Permission.CLIENT_MANAGE, Permission.CLIENT_READ] };

    await repository.createProfile('org', data);
    await repository.updateProfile('p', { ...data, description: 'x' });
    expect(prisma.accessProfile.create.mock.calls[0]?.[0].data).toEqual({
      organizationId: 'org',
      name: 'Secrétaire',
      description: null,
      permissions: [Permission.CLIENT_READ, Permission.CLIENT_MANAGE],
    });
    expect(prisma.accessProfile.update.mock.calls[0]?.[0].data.description).toBe('x');
    await expect(repository.findProfile('p')).resolves.toMatchObject({ id: 'p', userCount: 0 });
    await expect(repository.findProfile('x')).resolves.toBeNull();
    await repository.deleteProfile('p');
    expect(prisma.accessProfile.delete).toHaveBeenCalledWith({ where: { id: 'p' } });
  });

  it('finds a profile by its name, whatever the case', async () => {
    prisma.accessProfile.findFirst.mockResolvedValueOnce({ id: 'p' }).mockResolvedValueOnce(null);
    await expect(repository.findProfileIdByName('secrétaire')).resolves.toBe('p');
    await expect(repository.findProfileIdByName('x')).resolves.toBeNull();
    expect(prisma.accessProfile.findFirst.mock.calls[0]?.[0].where).toEqual({
      name: { equals: 'secrétaire', mode: 'insensitive' },
    });
  });

  it('groups everybody’s accesses by person', async () => {
    prisma.userAccess.findMany.mockResolvedValue([
      { userId: 'a', profileId: 'p', allWorksites: false, worksites: [{ worksiteId: 'A' }] },
      { userId: 'a', profileId: 'q', allWorksites: true, worksites: [] },
      { userId: 'b', profileId: 'p', allWorksites: false, worksites: [] },
    ]);
    await expect(repository.listUserAccesses()).resolves.toEqual([
      {
        userId: 'a',
        accesses: [
          { profileId: 'p', allWorksites: false, worksiteIds: ['A'] },
          { profileId: 'q', allWorksites: true, worksiteIds: [] },
        ],
      },
      { userId: 'b', accesses: [{ profileId: 'p', allWorksites: false, worksiteIds: [] }] },
    ]);
  });

  it('checks profiles, worksites and accounts against the company', async () => {
    prisma.accessProfile.findMany.mockResolvedValue([{ id: 'p' }]);
    prisma.worksite.findMany.mockResolvedValue([{ id: 'A' }]);
    prisma.user.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    await expect(repository.findProfileIds(['p', 'x'])).resolves.toEqual(['p']);
    await expect(repository.findWorksiteIds(['A', 'Z'])).resolves.toEqual(['A']);
    expect(prisma.worksite.findMany.mock.calls[0]?.[0].where).toEqual({
      id: { in: ['A', 'Z'] },
      deletedAt: null,
    });
    await expect(repository.isActiveUser('u')).resolves.toBe(true);
    await expect(repository.isActiveUser('gone')).resolves.toBe(false);
  });

  it('locks a profile’s row — of the company, named in the raw SQL — before reading it for a change', async () => {
    const order: string[] = [];
    (tx as unknown as { accessProfile: unknown }).accessProfile = {
      findFirst: vi
        .fn()
        .mockImplementationOnce(async () => {
          order.push('locate');
          return { organizationId: 'org-1' };
        })
        .mockImplementationOnce(async () => {
          order.push('read');
          return null;
        }),
    };
    tx.$executeRaw.mockImplementation(async (sql: TemplateStringsArray, ...args: unknown[]) => {
      if (sql.join('?').includes('pg_advisory_xact_lock')) {
        order.push('company');
        // The very key setUserAccesses and the worksite's team take.
        expect(args).toEqual(['administrators:org-1']);
      } else {
        order.push('profile');
        expect(args).toEqual(['p', 'org-1']);
      }
    });

    await repository.withProfileLocked('p', async (profile) => {
      order.push(`work ${profile === null ? 'null' : 'profile'}`);
    });

    // The company first, then the profile's row: one order for every writer.
    expect(order).toEqual(['locate', 'company', 'profile', 'read', 'work null']);
  });

  it('writes a worksite’s rows only: takes it out of the accesses that left, puts it on the ones that came', async () => {
    tx.userAccess.upsert = vi.fn(async () => ({ id: 'acc-sec' }));
    const deleteMany = vi.fn();
    const create = vi.fn();
    (tx as unknown as { userAccessWorksite: unknown }).userAccessWorksite = { deleteMany, create };

    await repository.applyWorksiteMembers(
      'org',
      'ws',
      { remove: [{ userId: 'f', profileId: 'chef' }], add: [{ userId: 'sec', profileId: 'chef' }] },
      tx as never,
    );

    // The link to this worksite only, never another worksite's, never the access itself.
    expect(deleteMany).toHaveBeenCalledWith({
      where: { worksiteId: 'ws', access: { userId: 'f', profileId: 'chef', allWorksites: false } },
    });
    expect(tx.userAccess.deleteMany).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith({ data: { organizationId: 'org', accessId: 'acc-sec', worksiteId: 'ws' } });
  });

  it('writes under the company’s lock, and counts its active administrators before and after', async () => {
    tx.userAccess.findMany.mockResolvedValue([{ userId: 'a' }, { userId: 'off' }]);
    tx.user.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    const order: string[] = [];
    tx.$executeRaw.mockImplementation(async () => order.push('lock'));
    const verify = vi.fn((before: number, after: number) => order.push(`verify ${before}→${after}`));

    const result = await repository.underAdministratorsLock(
      'org-1',
      async () => {
        order.push('write');
        return 'done';
      },
      verify,
    );

    expect(result).toBe('done');
    expect(order).toEqual(['lock', 'write', 'verify 1→0']);
    // One lock per company, the company named in the count too — not left to the tenant filter.
    expect(tx.$executeRaw.mock.calls[0]?.slice(1)).toEqual(['administrators:org-1']);
    expect(tx.userAccess.findMany.mock.calls[0]?.[0]).toMatchObject({
      where: { organizationId: 'org-1', profile: { isAdmin: true } },
    });
    // Active, and able to sign in: an invited administrator who has set no
    // password cannot act as one, and is not counted.
    expect(tx.user.count.mock.calls[0]?.[0]).toEqual({
      // Usable only: active, joined, a person with a password — an invitation never counts.
      where: { organizationId: 'org-1', kind: 'staff', active: true, joinedAt: { not: null }, person: { passwordHash: { not: null } }, id: { in: ['a', 'off'] } },
    });
  });

  it('lets a refusal from verify through — inside the transaction, so nothing is written', async () => {
    tx.userAccess.findMany.mockResolvedValue([]);
    tx.user.count.mockResolvedValue(0);
    await expect(
      repository.underAdministratorsLock('org-1', async () => undefined, () => {
        throw new LastAdministratorException();
      }),
    ).rejects.toBeInstanceOf(LastAdministratorException);
  });

  it('replaces a person’s accesses in one transaction', async () => {
    await repository.replaceUserAccesses('org', 'u', [
      { profileId: 'p', allWorksites: false, worksiteIds: ['A'] },
      { profileId: 'q', allWorksites: true, worksiteIds: ['ignored'] },
    ]);

    expect(tx.userAccess.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u' } });
    expect(tx.userAccess.create.mock.calls.map((call) => call[0].data)).toEqual([
      {
        organizationId: 'org',
        userId: 'u',
        profileId: 'p',
        allWorksites: false,
        worksites: { create: [{ organizationId: 'org', worksiteId: 'A' }] },
      },
      { organizationId: 'org', userId: 'u', profileId: 'q', allWorksites: true, worksites: undefined },
    ]);
  });

  it('forgets every access of an account', async () => {
    await repository.forget('u');
    expect(prisma.userAccess.deleteMany).toHaveBeenCalledWith({ where: { userId: 'u' } });
  });
});

describe('AccessService', () => {
  const store = {
    loadStanding: vi.fn(),
    listProfiles: vi.fn(),
    syncFromRole: vi.fn(),
    forget: vi.fn(),
  };
  const grant = baseGrant(UserRole.FOREMAN, ['A']);

  it('keeps a grant a moment, and forgets it when accesses change', async () => {
    const service = new AccessService(store as unknown as AccessRepositoryPort);
    store.loadStanding.mockResolvedValue({ active: true, grant });

    await service.grantFor('u');
    await service.grantFor('u');
    expect(store.loadStanding).toHaveBeenCalledTimes(1);

    await service.fromRole({ id: 'u', organizationId: 'org', role: UserRole.WORKER });
    await service.grantFor('u');
    expect(store.loadStanding).toHaveBeenCalledTimes(2);

    await service.forget('u');
    await service.grantFor('u');
    expect(store.loadStanding).toHaveBeenCalledTimes(3);
    expect(store.forget).toHaveBeenCalledWith('u', undefined);
  });

  it('tells an inactive account from an active one, from the same cache, and forgets it on a change', async () => {
    const service = new AccessService(store as unknown as AccessRepositoryPort);
    store.loadStanding.mockResolvedValue({ active: false, grant: { accesses: [] } });

    await expect(service.standingOf('u')).resolves.toEqual({ active: false, grant: { accesses: [] } });
    await expect(service.grantFor('u')).resolves.toEqual({ accesses: [] });
    expect(store.loadStanding).toHaveBeenCalledTimes(1);

    // Reactivated: the next request sees it, not the one in half a minute.
    store.loadStanding.mockResolvedValue({ active: true, grant });
    service.changed();
    await expect(service.standingOf('u')).resolves.toEqual({ active: true, grant });
    expect(store.loadStanding).toHaveBeenCalledTimes(2);
  });

  it('never puts back what a change replaced: a read begun before it is not kept', async () => {
    const service = new AccessService(store as unknown as AccessRepositoryPort);
    let finish: (standing: unknown) => void = () => undefined;
    store.loadStanding.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
    store.loadStanding.mockResolvedValue({ active: false, grant: { accesses: [] } });

    const slow = service.standingOf('u');
    service.changed(); // the account is deactivated while the read is in flight
    finish({ active: true, grant });
    await expect(slow).resolves.toEqual({ active: true, grant });

    // The next request reads again, and sees the deactivation.
    await expect(service.standingOf('u')).resolves.toMatchObject({ active: false });
    expect(store.loadStanding).toHaveBeenCalledTimes(2);
  });

  it('keeps what it read for its whole lifetime when nothing tells it of a change', async () => {
    const service = new AccessService(store as unknown as AccessRepositoryPort);
    store.loadStanding.mockResolvedValueOnce({ active: true, grant });
    store.loadStanding.mockResolvedValue({ active: false, grant: { accesses: [] } });

    await service.standingOf('u');
    // Deactivated elsewhere — another instance, a script — without changed():
    // admitted until the cache expires. The documented limit (docs/09).
    await expect(service.standingOf('u')).resolves.toMatchObject({ active: true });
  });

  it('reads it again once it is old', async () => {
    vi.useFakeTimers();
    const service = new AccessService(store as unknown as AccessRepositoryPort);
    store.loadStanding.mockResolvedValue({ active: true, grant });

    await service.grantFor('u');
    vi.advanceTimersByTime(31_000);
    await service.grantFor('u');

    expect(store.loadStanding).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('lists the profiles from the store', async () => {
    const service = new AccessService(store as unknown as AccessRepositoryPort);
    store.listProfiles.mockResolvedValue([]);
    await expect(service.listProfiles()).resolves.toEqual([]);
  });
});

describe('AccessController', () => {
  it('hands each route to the service, and tells the caller what they may do', async () => {
    const service = {
      listProfiles: vi.fn().mockResolvedValue([]),
      getProfile: vi.fn(),
      createProfile: vi.fn(),
      updateProfile: vi.fn(),
      deleteProfile: vi.fn(),
      listUserAccesses: vi.fn(),
      setUserAccesses: vi.fn(),
    };
    const controller = new AccessController(service as unknown as AccessService);
    const grant: IAccessGrant = {
      accesses: [{ permissions: [Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD], allWorksites: false, worksiteIds: ['A'] }],
    };
    const data = { name: 'Secrétaire', permissions: [Permission.CLIENT_READ] };
    const caller = { id: 'me', organizationId: 'org', role: UserRole.ADMIN, email: 'a@b.tn', grant, external: false, externalRole: null };

    await expect(controller.listProfiles(false)).resolves.toEqual([]);
    await controller.getProfile(false, 'p');
    // An outside party does not read how the company splits its rights.
    expect(() => controller.listProfiles(true)).toThrow(ForbiddenException);
    expect(() => controller.getProfile(true, 'p')).toThrow(ForbiddenException);
    await controller.createProfile('org', 'me', data);
    await controller.updateProfile('me', 'p', data);
    await controller.deleteProfile('p');
    await controller.listUserAccesses();
    await controller.setUserAccesses(caller, 'u', { accesses: [] });
    expect(service.createProfile).toHaveBeenCalledWith('org', data, 'me');
    expect(service.updateProfile).toHaveBeenCalledWith('p', data, 'me');
    expect(service.deleteProfile).toHaveBeenCalledWith('p');
    expect(service.setUserAccesses).toHaveBeenCalledWith(caller, 'u', []);
    expect(controller.mine(grant)).toEqual({
      ...grant,
      permissions: [Permission.WORKSITE_READ, Permission.TIMESHEET_READ, Permission.TIMESHEET_RECORD],
    });
  });
});

describe('profiles and accesses, the rules', () => {
  const repo = {
    loadStanding: vi.fn(),
    listProfiles: vi.fn(),
    findProfile: vi.fn(),
    findProfileIdByName: vi.fn(),
    createProfile: vi.fn(),
    updateProfile: vi.fn(),
    withProfileLocked: vi.fn(),
    deleteProfile: vi.fn(),
    listUserAccesses: vi.fn(),
    findProfileIds: vi.fn(),
    findWorksiteIds: vi.fn(),
    isActiveUser: vi.fn(),
    holdsAdministratorProfile: vi.fn(),
    isAdministratorsToManage: vi.fn(),
    outsideParty: vi.fn(),
    worksiteMembers: vi.fn(),
    applyWorksiteMembers: vi.fn(),
    holdsProfile: vi.fn(),
    outsideRolesHolding: vi.fn(),
    underAdministratorsLock: vi.fn(),
    replaceUserAccesses: vi.fn(),
    syncFromRole: vi.fn(),
    forget: vi.fn(),
  };
  const service = new AccessService(repo as unknown as AccessRepositoryPort);
  // The row lock, as the database would run it: the profile as it is, then the work.
  const PROFILE_TX = { profileTransaction: true };
  beforeEach(() => {
    // Staff by default; held by no outside party. A target is an
    // administrator's to manage when it holds the administrator's profile,
    // unless a test says it is the signatory or the engineer.
    repo.isAdministratorsToManage.mockImplementation(async (id: string, tx?: unknown) => repo.holdsAdministratorProfile(id, tx));
    repo.outsideParty.mockResolvedValue(null);
    repo.outsideRolesHolding.mockResolvedValue([]);
    repo.withProfileLocked.mockImplementation(
      async (id: string, work: (profile: unknown, tx: unknown) => Promise<unknown>) =>
        work(await repo.findProfile(id), PROFILE_TX),
    );
  });
  const profile = (
    over: Partial<{ id: string; isAdmin: boolean; userCount: number; permissions: Permission[] }> = {},
  ) => ({
    id: 'p',
    name: 'Secrétaire',
    description: null,
    permissions: [],
    isAdmin: false,
    baseKey: null,
    userCount: 0,
    ...over,
  });
  const data = { name: '  Secrétaire ', permissions: [Permission.CLIENT_READ] };
  const admin = { id: 'me', organizationId: 'org' };

  it('lets only an administrator put a permission that changes the company in a profile', async () => {
    repo.isActiveUser.mockResolvedValue(true);
    repo.findProfileIdByName.mockResolvedValue(null);
    repo.holdsAdministratorProfile.mockImplementation(async (id: string) => id === 'admin');
    const hr = { name: 'RH', permissions: [Permission.WORKER_READ, Permission.WORKER_MANAGE] };

    await expect(service.createProfile('org', hr, 'sec')).rejects.toBeInstanceOf(AdministratorsOnlyException);
    expect(repo.createProfile).not.toHaveBeenCalled();
    await service.createProfile('org', hr, 'admin');
    expect(repo.createProfile).toHaveBeenCalledTimes(1);

    // Changing a profile: adding one is refused; keeping one already there is not an addition.
    repo.findProfile.mockResolvedValue(profile({ permissions: [Permission.WORKER_READ] }));
    repo.findProfileIdByName.mockResolvedValue('p');
    repo.holdsProfile.mockResolvedValue(false);
    await expect(service.updateProfile('p', hr, 'sec')).rejects.toBeInstanceOf(AdministratorsOnlyException);
    repo.findProfile.mockResolvedValue(profile({ permissions: [Permission.WORKER_READ, Permission.WORKER_MANAGE] }));
    await service.updateProfile('p', { ...hr, name: 'RH et paie' }, 'sec');
    expect(repo.updateProfile).toHaveBeenCalledTimes(1);
  });

  it('lets only an administrator put the client’s signature in a profile', async () => {
    repo.isActiveUser.mockResolvedValue(true);
    repo.findProfileIdByName.mockResolvedValue(null);
    repo.holdsAdministratorProfile.mockImplementation(async (id: string) => id === 'admin');
    const moe = { name: 'MOE', permissions: [Permission.WORKSITE_READ, Permission.MEASUREMENT_SIGN] };

    await expect(service.createProfile('org', moe, 'sec')).rejects.toBeInstanceOf(AdministratorsOnlyException);
    await service.createProfile('org', moe, 'admin');
    expect(repo.createProfile).toHaveBeenCalledTimes(1);
  });

  it('lets only an administrator take the client’s signature back out of a profile', async () => {
    repo.isActiveUser.mockResolvedValue(true);
    repo.findProfileIdByName.mockResolvedValue('p');
    repo.holdsProfile.mockResolvedValue(false);
    repo.holdsAdministratorProfile.mockImplementation(async (id: string) => id === 'admin');
    repo.findProfile.mockResolvedValue(
      profile({ permissions: [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN] }),
    );
    const withoutSign = { name: 'MOE', permissions: [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ] };

    await expect(service.updateProfile('p', withoutSign, 'sec')).rejects.toBeInstanceOf(AdministratorsOnlyException);
    expect(repo.updateProfile).not.toHaveBeenCalled();
    // Keeping it, and taking away what is anyone's to take, is hers.
    await service.updateProfile('p', { name: 'MOE', permissions: [Permission.WORKSITE_READ, Permission.MEASUREMENT_SIGN] }, 'sec');
    expect(repo.updateProfile).toHaveBeenCalledTimes(1);
    // The administrator takes the signature back.
    await service.updateProfile('p', withoutSign, 'admin');
    expect(repo.updateProfile).toHaveBeenCalledTimes(2);
  });

  it('keeps a profile within the boundary of each outside role that holds it — a laboratory’s takes no signature', async () => {
    repo.findProfile.mockResolvedValue(profile({ permissions: [Permission.WORKSITE_READ] }));
    repo.findProfileIdByName.mockResolvedValue('p');
    repo.isActiveUser.mockResolvedValue(true);
    repo.holdsAdministratorProfile.mockResolvedValue(true);
    const signing = { name: 'MOE', permissions: [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN] };

    // Held by an engineer and a laboratory: the laboratory's boundary refuses it.
    repo.outsideRolesHolding.mockResolvedValue([ExternalRole.ENGINEER, ExternalRole.LABORATORY]);
    await expect(service.updateProfile('p', signing, 'admin')).rejects.toBeInstanceOf(BeyondExternalBoundaryException);
    // An account with no role known: the strictest boundary.
    repo.outsideRolesHolding.mockResolvedValue([null]);
    await expect(service.updateProfile('p', signing, 'admin')).rejects.toBeInstanceOf(BeyondExternalBoundaryException);
    expect(repo.updateProfile).not.toHaveBeenCalled();

    // Held by engineers alone: within theirs.
    repo.outsideRolesHolding.mockResolvedValue([ExternalRole.ENGINEER]);
    await service.updateProfile('p', signing, 'admin');
    expect(repo.updateProfile).toHaveBeenCalledTimes(1);
  });

  it('gives the project lead’s role — its base profile changes the company — only as an administrator', async () => {
    repo.holdsAdministratorProfile.mockImplementation(async (id: string) => id === 'admin');

    await expect(service.assertMayManage('sec', null, { role: UserRole.SITE_MANAGER })).rejects.toBeInstanceOf(
      AdministratorsOnlyException,
    );
    await expect(service.assertMayManage('sec', null, { role: UserRole.FOREMAN })).resolves.toBeUndefined();
    await expect(service.assertMayManage('admin', null, { role: UserRole.SITE_MANAGER })).resolves.toBeUndefined();
  });

  it('refuses a profile that manages safety reports without reading them — created, changed, or only renamed', async () => {
    const refusal = { kind: 'invalid-input', fieldErrors: [{ field: 'permissions', code: 'access.errors.manageNeedsRead' }] };
    const blind = { name: 'Sécurité', permissions: [Permission.HSE_REPORT, Permission.HSE_MANAGE] };
    repo.findProfileIdByName.mockResolvedValue(null);
    await expect(service.createProfile('org', blind)).rejects.toMatchObject(refusal);
    expect(repo.createProfile).not.toHaveBeenCalled();

    // Saved before the rule, sent back as it was under another name.
    repo.findProfile.mockResolvedValue(profile({ permissions: blind.permissions }));
    await expect(service.updateProfile('p', { ...blind, name: 'HSE' })).rejects.toMatchObject(refusal);
    expect(repo.updateProfile).not.toHaveBeenCalled();

    // Either way out: reading too, or managing no more.
    for (const permissions of [[...blind.permissions, Permission.HSE_READ], [Permission.HSE_REPORT]]) {
      await service.createProfile('org', { name: 'Sécurité', permissions });
      await service.updateProfile('p', { name: 'Sécurité', permissions });
      expect(repo.updateProfile).toHaveBeenLastCalledWith('p', { name: 'Sécurité', permissions }, PROFILE_TX);
    }
  });

  it('says who may not change a profile before what is wrong with it', async () => {
    repo.isActiveUser.mockResolvedValue(true);
    repo.findProfile.mockResolvedValue(profile());
    repo.findProfileIdByName.mockResolvedValue(null);
    repo.holdsAdministratorProfile.mockResolvedValue(false);
    repo.holdsProfile.mockResolvedValue(true);
    const blind = { name: 'Sécurité', permissions: [Permission.HSE_MANAGE] };
    await expect(service.updateProfile('p', blind, 'sec')).rejects.toBeInstanceOf(OwnProfileException);
    await expect(service.createProfile('org', { ...blind, permissions: [...blind.permissions, Permission.WORKER_MANAGE] }, 'sec')).rejects.toBeInstanceOf(AdministratorsOnlyException);
  });

  it('creates a profile under a name nobody else uses', async () => {
    repo.findProfileIdByName.mockResolvedValueOnce(null).mockResolvedValueOnce('other');
    await service.createProfile('org', data);
    expect(repo.createProfile).toHaveBeenCalledWith('org', { ...data, name: 'Secrétaire' });
    await expect(service.createProfile('org', data)).rejects.toBeInstanceOf(ProfileNameTakenException);
  });

  it('changes a profile — for everybody at once — but never the administrator’s', async () => {
    repo.findProfile.mockResolvedValue(profile());
    repo.findProfileIdByName.mockResolvedValue('p');
    repo.loadStanding.mockResolvedValue({ active: true, grant: { accesses: [] } });
    await service.grantFor('u');
    await service.updateProfile('p', data);
    await service.grantFor('u');
    expect(repo.loadStanding).toHaveBeenCalledTimes(2);

    repo.findProfileIdByName.mockResolvedValue('other');
    await expect(service.updateProfile('p', data)).rejects.toBeInstanceOf(ProfileNameTakenException);
    repo.findProfile.mockResolvedValue(profile({ isAdmin: true }));
    await expect(service.updateProfile('p', data)).rejects.toBeInstanceOf(AdminProfileLockedException);
    repo.findProfile.mockResolvedValue(null);
    await expect(service.updateProfile('x', data)).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('keeps a profile an outside party holds within the outside boundary', async () => {
    repo.findProfile.mockResolvedValue(profile());
    repo.findProfileIdByName.mockResolvedValue('p');
    repo.isActiveUser.mockResolvedValue(true);
    repo.outsideRolesHolding.mockResolvedValue([ExternalRole.ENGINEER]);

    await expect(
      service.updateProfile('p', { name: 'MOE', permissions: [Permission.WORKSITE_READ, Permission.BUDGET_READ] }, 'admin'),
    ).rejects.toBeInstanceOf(BeyondExternalBoundaryException);
    expect(repo.updateProfile).not.toHaveBeenCalled();

    // Who holds it is read on the locked transaction, not before.
    expect(repo.outsideRolesHolding).toHaveBeenCalledWith('p', PROFILE_TX);

    await service.updateProfile('p', { name: 'MOE', permissions: [Permission.WORKSITE_READ] }, 'admin');
    expect(repo.updateProfile).toHaveBeenCalledTimes(1);
  });

  it('reckons what a change adds on the profile as it is under the lock, not on an earlier read', async () => {
    repo.isActiveUser.mockResolvedValue(true);
    repo.findProfileIdByName.mockResolvedValue('p');
    repo.holdsProfile.mockResolvedValue(false);
    repo.holdsAdministratorProfile.mockResolvedValue(false);
    // An earlier read would say worker:manage is new; under the lock, it is already there.
    repo.findProfile.mockResolvedValue(profile({ permissions: [Permission.WORKER_READ] }));
    repo.withProfileLocked.mockImplementation(async (_id: string, work: (p: unknown, tx: unknown) => Promise<unknown>) =>
      work(profile({ permissions: [Permission.WORKER_READ, Permission.WORKER_MANAGE] }), PROFILE_TX),
    );

    await service.updateProfile('p', { name: 'RH', permissions: [Permission.WORKER_READ, Permission.WORKER_MANAGE] }, 'sec');

    expect(repo.updateProfile).toHaveBeenCalledWith('p', expect.anything(), PROFILE_TX);
  });

  it('lets nobody but an administrator change a profile they hold', async () => {
    repo.findProfile.mockResolvedValue(profile());
    repo.findProfileIdByName.mockResolvedValue('p');
    repo.isActiveUser.mockResolvedValue(true);
    repo.holdsProfile.mockResolvedValue(true);
    repo.holdsAdministratorProfile.mockResolvedValue(false);
    await expect(service.updateProfile('p', data, 'sec')).rejects.toBeInstanceOf(OwnProfileException);
    expect(repo.updateProfile).not.toHaveBeenCalled();

    repo.holdsAdministratorProfile.mockResolvedValue(true);
    await service.updateProfile('p', data, 'admin');
    expect(repo.updateProfile).toHaveBeenCalledTimes(1);
  });

  it('refuses a profile change from a caller deactivated a moment ago — read again, not from the cache', async () => {
    repo.findProfile.mockResolvedValue(profile());
    repo.isActiveUser.mockResolvedValue(false);
    repo.holdsAdministratorProfile.mockResolvedValue(true);

    await expect(service.updateProfile('p', data, 'admin')).rejects.toBeInstanceOf(CallerNoLongerActiveException);
    expect(repo.updateProfile).not.toHaveBeenCalled();
  });

  it('deletes a profile nobody holds, and only that', async () => {
    repo.findProfile.mockResolvedValueOnce(profile());
    await service.deleteProfile('p');
    expect(repo.deleteProfile).toHaveBeenCalledWith('p');

    repo.findProfile.mockResolvedValueOnce(profile({ userCount: 2 }));
    await expect(service.deleteProfile('p')).rejects.toBeInstanceOf(ProfileInUseException);
    repo.findProfile.mockResolvedValueOnce(profile({ isAdmin: true }));
    await expect(service.deleteProfile('p')).rejects.toBeInstanceOf(AdminProfileLockedException);
  });

  describe('setting someone’s accesses', () => {
    const TX = { transaction: true };
    let holders = new Set<string>();
    let activeAdministrators = new Set<string>();
    beforeEach(() => {
      repo.isActiveUser.mockResolvedValue(true);
      repo.findProfileIds.mockImplementation(async (ids: string[]) => ids);
      repo.findWorksiteIds.mockImplementation(async (ids: string[]) => ids);
      holders = new Set(['me']);
      activeAdministrators = new Set(['me']);
      repo.holdsAdministratorProfile.mockImplementation(async (id: string) => holders.has(id));
      // The lock, as the database would run it: write, then count.
      repo.underAdministratorsLock.mockImplementation(
        async (_org: string, write: (tx: unknown) => Promise<unknown>, verify: (b: number, a: number) => void) => {
          const before = activeAdministrators.size;
          const snapshot = new Set(activeAdministrators);
          const result = await write(TX);
          try {
            verify(before, activeAdministrators.size);
          } catch (error) {
            activeAdministrators = snapshot; // rolled back
            throw error;
          }
          return result;
        },
      );
      repo.replaceUserAccesses.mockImplementation(
        async (_org: string, userId: string, accesses: { profileId: string }[]) => {
          const admin = accesses.some((access) => access.profileId === 'admin');
          for (const set of [holders, activeAdministrators]) {
            if (admin) set.add(userId);
            else set.delete(userId);
          }
        },
      );
      repo.listProfiles.mockResolvedValue([
        profile({ id: 'admin', isAdmin: true, permissions: Object.values(Permission) }),
        profile({ id: 'p', permissions: [Permission.CLIENT_READ] }),
        profile({ id: 'chef', permissions: [Permission.WORKSITE_READ, Permission.TIMESHEET_MANAGE] }),
        // Changes the company: workers' records.
        profile({ id: 'hr', permissions: [Permission.WORKSITE_READ, Permission.WORKER_MANAGE] }),
        // Reads the pay of every worksite: a privilege though a read.
        profile({ id: 'payReader', permissions: [Permission.WORKSITE_READ, Permission.PAYROLL_READ] }),
      ]);
    });

    it('gives a profile that changes the company on every worksite only, and only as an administrator', async () => {
      const onAList = [{ profileId: 'hr', allWorksites: false, worksiteIds: ['A'] }];
      await expect(service.setUserAccesses(admin, 'u', onAList)).rejects.toBeInstanceOf(CompanyWideProfileException);

      const secretary = { id: 'sec', organizationId: 'org' };
      const everywhere = [{ profileId: 'hr', allWorksites: true, worksiteIds: [] }];
      await expect(service.setUserAccesses(secretary, 'u', everywhere)).rejects.toBeInstanceOf(
        AdministratorsOnlyException,
      );
      expect(repo.replaceUserAccesses).not.toHaveBeenCalled();

      await service.setUserAccesses(admin, 'u', everywhere);
      expect(repo.replaceUserAccesses).toHaveBeenCalledTimes(1);
    });

    it('gives a profile reading the pay on every worksite only, and only as an administrator', async () => {
      const onAList = [{ profileId: 'payReader', allWorksites: false, worksiteIds: ['A'] }];
      await expect(service.setUserAccesses(admin, 'u', onAList)).rejects.toBeInstanceOf(CompanyWideProfileException);
      const everywhere = [{ profileId: 'payReader', allWorksites: true, worksiteIds: [] }];
      await expect(service.setUserAccesses({ id: 'sec', organizationId: 'org' }, 'u', everywhere)).rejects.toBeInstanceOf(
        AdministratorsOnlyException,
      );
      expect(repo.replaceUserAccesses).not.toHaveBeenCalled();
      await service.setUserAccesses(admin, 'u', everywhere);
      expect(repo.replaceUserAccesses).toHaveBeenCalledTimes(1);
    });

    it('refuses an access that works on worksites but covers none — and checks again when assigning', async () => {
      const none = [{ profileId: 'chef', allWorksites: false, worksiteIds: [] }];
      await expect(service.setUserAccesses(admin, 'u', none)).rejects.toBeInstanceOf(
        AccessWithoutWorksiteException,
      );
      await expect(service.assign('org', 'u', none)).rejects.toBeInstanceOf(AccessWithoutWorksiteException);
      // A profile about the company alone is whole without a worksite.
      await service.assign('org', 'u', [{ profileId: 'p', allWorksites: false, worksiteIds: [] }]);
      expect(repo.replaceUserAccesses).toHaveBeenCalledTimes(1);
    });

    it('asks again, under the lock, whether the inviter may give the accesses — a profile widened since is read as it is', async () => {
      const chosen = [{ profileId: 'reader', allWorksites: false, worksiteIds: ['ws'] }];
      // Under the lock, the profile now carries the client's signature.
      repo.listProfiles.mockImplementation(async (tx?: unknown) => [
        profile({
          id: 'reader',
          permissions:
            tx === TX
              ? [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN]
              : [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ],
        }),
      ]);

      await expect(service.assign('org', 'new', chosen, { invitedById: 'sec' })).rejects.toBeInstanceOf(
        AdministratorsOnlyException,
      );
      expect(repo.replaceUserAccesses).not.toHaveBeenCalled();
      // By an administrator, the same goes through.
      await service.assign('org', 'new', chosen, { invitedById: 'me' });
      expect(repo.replaceUserAccesses).toHaveBeenCalledTimes(1);
    });

    it('replaces them, merged per profile and scope', async () => {
      await service.setUserAccesses(admin, 'u', [
        { profileId: 'p', allWorksites: false, worksiteIds: ['A'] },
        { profileId: 'p', allWorksites: false, worksiteIds: ['B', 'A'] },
      ]);
      expect(repo.replaceUserAccesses).toHaveBeenCalledWith(
        'org',
        'u',
        [{ profileId: 'p', allWorksites: false, worksiteIds: ['A', 'B'] }],
        TX,
      );
    });

    it('refuses one’s own, an unknown account, profile or worksite', async () => {
      await expect(service.setUserAccesses(admin, 'me', [])).rejects.toBeInstanceOf(OwnAccessException);

      repo.isActiveUser.mockImplementation(async (id: string) => id !== 'u');
      await expect(service.setUserAccesses(admin, 'u', [])).rejects.toBeInstanceOf(ResourceNotFoundException);
      repo.isActiveUser.mockResolvedValue(true);

      await expect(
        service.setUserAccesses(admin, 'u', [{ profileId: 'x', allWorksites: true, worksiteIds: [] }]),
      ).rejects.toBeInstanceOf(UnknownProfileException);

      repo.findWorksiteIds.mockResolvedValueOnce([]);
      await expect(
        service.setUserAccesses(admin, 'u', [{ profileId: 'p', allWorksites: false, worksiteIds: ['Z'] }]),
      ).rejects.toBeInstanceOf(UnknownWorksiteException);
      expect(repo.replaceUserAccesses).not.toHaveBeenCalled();
    });

    it('never leaves the company without an active administrator — counted under the lock', async () => {
      // 'me' holds the profile but is no longer counted (deactivated); 'u' is the last one.
      holders.add('u');
      activeAdministrators = new Set(['u']);

      await expect(service.setUserAccesses(admin, 'u', [])).rejects.toBeInstanceOf(LastAdministratorException);
      expect(activeAdministrators.has('u')).toBe(true);

      await service.setUserAccesses(admin, 'w', [{ profileId: 'admin', allWorksites: true, worksiteIds: [] }]);
      await service.setUserAccesses(admin, 'u', []);
      expect([...activeAdministrators]).toEqual(['w']);
    });

    it('keeps an outside party within its boundary: named worksites, an outside profile', async () => {
      repo.outsideParty.mockResolvedValue({ role: null });
      repo.listProfiles.mockResolvedValue([
        profile({ id: 'admin', isAdmin: true, permissions: Object.values(Permission) }),
        profile({ id: 'moe', permissions: [Permission.WORKSITE_READ] }),
        profile({ id: 'chef', permissions: [Permission.WORKSITE_READ, Permission.TIMESHEET_MANAGE] }),
      ]);

      for (const accesses of [
        [{ profileId: 'moe', allWorksites: true, worksiteIds: [] }],
        [{ profileId: 'chef', allWorksites: false, worksiteIds: ['A'] }],
        [{ profileId: 'admin', allWorksites: false, worksiteIds: ['A'] }],
      ]) {
        await expect(service.setUserAccesses(admin, 'x', accesses)).rejects.toBeInstanceOf(
          BeyondExternalBoundaryException,
        );
      }
      await expect(
        service.assign('org', 'x', [{ profileId: 'chef', allWorksites: false, worksiteIds: ['A'] }], { external: true, externalRole: null }),
      ).rejects.toBeInstanceOf(BeyondExternalBoundaryException);
      expect(repo.replaceUserAccesses).not.toHaveBeenCalled();

      await service.setUserAccesses(admin, 'x', [{ profileId: 'moe', allWorksites: false, worksiteIds: ['A'] }]);
      expect(repo.replaceUserAccesses).toHaveBeenCalledTimes(1);
    });

    it('refuses a caller deactivated a moment ago — read again, not from the cache', async () => {
      repo.isActiveUser.mockImplementation(async (id: string) => id !== 'me');
      await expect(
        service.setUserAccesses(admin, 'u', [{ profileId: 'p', allWorksites: false, worksiteIds: [] }]),
      ).rejects.toBeInstanceOf(CallerNoLongerActiveException);
      expect(repo.replaceUserAccesses).not.toHaveBeenCalled();
    });

    it('lets only an administrator invite one, by profile — the account not created yet', async () => {
      await expect(
        service.assertMayManage('sec', null, { accesses: [{ profileId: 'admin', allWorksites: true, worksiteIds: [] }] }),
      ).rejects.toBeInstanceOf(AdministratorsOnlyException);
      await expect(service.assertMayManage('sec', null, { role: UserRole.ADMIN })).rejects.toBeInstanceOf(
        AdministratorsOnlyException,
      );
      await expect(
        service.assertMayManage('sec', null, { accesses: [{ profileId: 'p', allWorksites: false, worksiteIds: [] }] }),
      ).resolves.toBeUndefined();
      await expect(service.assertMayManage('me', null, { role: UserRole.ADMIN })).resolves.toBeUndefined();
    });

    describe('a worksite’s team', () => {
      const conductor = { id: 'cond', organizationId: 'org' };
      /** The team as it is when the lock is held — read on the transaction. */
      let onWorksite: { userId: string; profileId: string }[];
      beforeEach(() => {
        repo.isActiveUser.mockResolvedValue(true);
        onWorksite = [
          { userId: 'cond', profileId: 'chef' },
          { userId: 'f', profileId: 'chef' },
        ];
        repo.worksiteMembers.mockImplementation(async () => onWorksite);
      });

      it('never lets the caller change their own line — not even to the administrator’s profile', async () => {
        await expect(
          service.setWorksiteMembers(conductor, 'ws', [
            { userId: 'cond', profileId: 'admin' },
            { userId: 'f', profileId: 'chef' },
          ]),
        ).rejects.toBeInstanceOf(OwnAccessException);
        expect(repo.applyWorksiteMembers).not.toHaveBeenCalled();
      });

      it('gives or takes the administrator’s profile only from an administrator', async () => {
        await expect(
          service.setWorksiteMembers(conductor, 'ws', [
            { userId: 'cond', profileId: 'chef' },
            { userId: 'f', profileId: 'admin' },
          ]),
        ).rejects.toBeInstanceOf(AdministratorsOnlyException);

        // Taken off: 'w', an administrator, held this worksite.
        onWorksite = [
          { userId: 'cond', profileId: 'chef' },
          { userId: 'w', profileId: 'chef' },
        ];
        holders.add('w');
        await expect(
          service.setWorksiteMembers(conductor, 'ws', [{ userId: 'cond', profileId: 'chef' }]),
        ).rejects.toBeInstanceOf(AdministratorsOnlyException);
        expect(repo.applyWorksiteMembers).not.toHaveBeenCalled();
      });

      it('reads the team under the lock, and writes this worksite’s rows only — who left, who came', async () => {
        await service.setWorksiteMembers(conductor, 'ws', [
          { userId: 'cond', profileId: 'chef' },
          { userId: 'sec', profileId: 'chef' },
        ]);

        // Read on the transaction the lock holds, not before it.
        expect(repo.worksiteMembers).toHaveBeenCalledWith('ws', TX);
        expect(repo.applyWorksiteMembers).toHaveBeenCalledWith(
          'org',
          'ws',
          { remove: [{ userId: 'f', profileId: 'chef' }], add: [{ userId: 'sec', profileId: 'chef' }] },
          TX,
        );
        // Nothing else of anyone's accesses is rewritten — other worksites included.
        expect(repo.replaceUserAccesses).not.toHaveBeenCalled();
        expect(repo.underAdministratorsLock).toHaveBeenCalledTimes(1);
      });

      it('writes nothing when the team does not change', async () => {
        await service.setWorksiteMembers(conductor, 'ws', [
          { userId: 'f', profileId: 'chef' },
          { userId: 'cond', profileId: 'chef' },
        ]);
        expect(repo.applyWorksiteMembers).not.toHaveBeenCalled();
      });

      it('refuses a profile that changes the company: 403 from a non-administrator', async () => {
        await expect(
          service.setWorksiteMembers(conductor, 'ws', [
            { userId: 'cond', profileId: 'chef' },
            { userId: 'f', profileId: 'chef' },
            { userId: 'sec', profileId: 'hr' },
          ]),
        ).rejects.toBeInstanceOf(AdministratorsOnlyException);
        expect(repo.applyWorksiteMembers).not.toHaveBeenCalled();
      });

      it('keeps an outside party within its boundary on a worksite’s team too', async () => {
        repo.outsideParty.mockImplementation(async (id: string) => (id === 'moe' ? { role: null } : null));
        await expect(
          service.setWorksiteMembers(conductor, 'ws', [
            { userId: 'cond', profileId: 'chef' },
            { userId: 'f', profileId: 'chef' },
            { userId: 'moe', profileId: 'chef' },
          ]),
        ).rejects.toBeInstanceOf(BeyondExternalBoundaryException);
        expect(repo.applyWorksiteMembers).not.toHaveBeenCalled();
      });

      it('checks each new access like any other', async () => {
        // The worksite is not the company's (or was deleted meanwhile).
        repo.findWorksiteIds.mockImplementation(async (ids: string[]) => ids.filter((id) => id !== 'ws'));
        await expect(
          service.setWorksiteMembers(conductor, 'ws', [
            { userId: 'cond', profileId: 'chef' },
            { userId: 'sec', profileId: 'chef' },
          ]),
        ).rejects.toBeInstanceOf(UnknownWorksiteException);
        expect(repo.applyWorksiteMembers).not.toHaveBeenCalled();
      });
    });

    it('checks a person’s accesses under the lock, on its transaction', async () => {
      await service.setUserAccesses(admin, 'u', [{ profileId: 'p', allWorksites: false, worksiteIds: [] }]);

      expect(repo.listProfiles).toHaveBeenCalledWith(TX);
      expect(repo.underAdministratorsLock).toHaveBeenCalledTimes(1);
      // Nothing read for the check before the lock was held.
      expect(repo.listProfiles.mock.invocationCallOrder[0]).toBeGreaterThan(
        repo.underAdministratorsLock.mock.invocationCallOrder[0]!,
      );
    });

    it('gives an invited person their accesses under the same lock, checked and written on its transaction', async () => {
      await service.assign('org-1', 'new', [{ profileId: 'p', allWorksites: false, worksiteIds: ['A'] }]);

      expect(repo.underAdministratorsLock).toHaveBeenCalledTimes(1);
      expect(repo.underAdministratorsLock.mock.calls[0]?.[0]).toBe('org-1');
      expect(repo.listProfiles).toHaveBeenCalledWith(TX);
      expect(repo.replaceUserAccesses).toHaveBeenCalledWith('org-1', 'new', expect.anything(), TX);
      // The profile is read once the lock is held, not before.
      expect(repo.listProfiles.mock.invocationCallOrder[0]).toBeGreaterThan(
        repo.underAdministratorsLock.mock.invocationCallOrder[0]!,
      );
    });

    it('lets only an administrator name an outside party to a role that opens more — the engineer’s (4b)', async () => {
      // Holds no administrator's profile; « me » does.
      await expect(service.assertMayManage('sec', null, { externalRole: ExternalRole.ENGINEER })).rejects.toBeInstanceOf(
        AdministratorsOnlyException,
      );
      // A role that opens nothing more is an account manager's to give.
      for (const role of [ExternalRole.OWNER, ExternalRole.INSPECTOR, ExternalRole.LABORATORY, null]) {
        await expect(service.assertMayManage('sec', null, { externalRole: role })).resolves.toBeUndefined();
      }
      await expect(service.assertMayManage('me', null, { externalRole: ExternalRole.ENGINEER })).resolves.toBeUndefined();
    });

    it('lets only an administrator change the engineer or the client’s signatory — reactivating them included', async () => {
      const secretary = { id: 'sec', organizationId: 'org' };
      repo.isAdministratorsToManage.mockImplementation(async (id: string) => id === 'engineer' || holders.has(id));

      // What PATCH /users/:id asks, whatever it changes: the target as it stands decides.
      await expect(service.assertMayManage(secretary.id, 'engineer', {})).rejects.toBeInstanceOf(AdministratorsOnlyException);
      await expect(service.assertMayManage(secretary.id, 'engineer', { role: UserRole.WORKER })).rejects.toBeInstanceOf(
        AdministratorsOnlyException,
      );
      await expect(service.assertMayManage(secretary.id, 'w', {})).resolves.toBeUndefined();
      await expect(service.assertMayManage(admin.id, 'engineer', {})).resolves.toBeUndefined();
    });

    it('lets only an administrator manage an administrator, or make one', async () => {
      const secretary = { id: 'sec', organizationId: 'org' };
      holders.add('u');

      await expect(service.setUserAccesses(secretary, 'u', [])).rejects.toBeInstanceOf(AdministratorsOnlyException);
      await expect(
        service.setUserAccesses(secretary, 'w', [{ profileId: 'admin', allWorksites: true, worksiteIds: [] }]),
      ).rejects.toBeInstanceOf(AdministratorsOnlyException);
      expect(repo.replaceUserAccesses).not.toHaveBeenCalled();

      // The other accounts are hers to manage.
      await service.setUserAccesses(secretary, 'w', [{ profileId: 'p', allWorksites: false, worksiteIds: [] }]);
      expect(repo.replaceUserAccesses).toHaveBeenCalledTimes(1);
    });

    it('lets only an administrator give the client’s signature, though it is held on named worksites', async () => {
      const secretary = { id: 'sec', organizationId: 'org' };
      repo.listProfiles.mockResolvedValue([
        profile({ id: 'admin', isAdmin: true, permissions: Object.values(Permission) }),
        profile({ id: 'moe', permissions: [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN] }),
        profile({ id: 'reader', permissions: [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ] }),
      ]);
      repo.outsideParty.mockResolvedValue({ role: ExternalRole.ENGINEER });

      await expect(
        service.setUserAccesses(secretary, 'w', [{ profileId: 'moe', allWorksites: false, worksiteIds: ['ws'] }]),
      ).rejects.toBeInstanceOf(AdministratorsOnlyException);
      expect(repo.replaceUserAccesses).not.toHaveBeenCalled();

      // Reading the statements is hers to give; the signature, an administrator's.
      await service.setUserAccesses(secretary, 'w', [{ profileId: 'reader', allWorksites: false, worksiteIds: ['ws'] }]);
      await service.setUserAccesses(admin, 'w', [{ profileId: 'moe', allWorksites: false, worksiteIds: ['ws'] }]);
      expect(repo.replaceUserAccesses).toHaveBeenCalledTimes(2);
    });

    it('clears what was cached once the change is written — refused or not', async () => {
      repo.loadStanding.mockResolvedValue({ active: true, grant: { accesses: [] } });
      await service.grantFor('x');
      holders.add('u');
      activeAdministrators = new Set(['u']);
      await expect(service.setUserAccesses(admin, 'u', [])).rejects.toBeInstanceOf(LastAdministratorException);
      await service.grantFor('x');
      expect(repo.loadStanding).toHaveBeenCalledTimes(2);
    });
  });

  it('merges nothing on every worksite but the profile', () => {
    expect(
      mergeAccesses([
        { profileId: 'p', allWorksites: true, worksiteIds: ['A'] },
        { profileId: 'p', allWorksites: false, worksiteIds: ['B'] },
      ]),
    ).toEqual([
      { profileId: 'p', allWorksites: true, worksiteIds: [] },
      { profileId: 'p', allWorksites: false, worksiteIds: ['B'] },
    ]);
  });
});
