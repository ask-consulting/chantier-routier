import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { WorksiteTeamRepository } from './worksite-team.repository';

const tx = {
  userAccessWorksite: { deleteMany: vi.fn(), create: vi.fn() },
  userAccess: { upsert: vi.fn() },
};
const prisma = {
  userAccess: { findMany: vi.fn() },
  accessProfile: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  worksite: { findMany: vi.fn() },
  $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
};
const repository = new WorksiteTeamRepository(prisma as unknown as TenantPrismaClient);

beforeEach(() => vi.resetAllMocks());

describe('WorksiteTeamRepository', () => {
  it('names whoever an access covers the worksite for — its own team first — and nothing more', async () => {
    prisma.userAccess.findMany.mockResolvedValue([
      { userId: 'u', allWorksites: true, profile: { id: 'lead', name: 'Chef de projet' } },
      { userId: 'u', allWorksites: false, profile: { id: 'chef', name: 'Chef de chantier' } },
      { userId: 'gone', allWorksites: false, profile: { id: 'chef', name: 'Chef de chantier' } },
    ]);
    prisma.user.findMany.mockResolvedValue([{ id: 'u', firstName: 'Mohamed', lastName: 'Ayari' }]);

    await expect(repository.listMembers('ws')).resolves.toEqual([
      {
        userId: 'u',
        firstName: 'Mohamed',
        lastName: 'Ayari',
        profileId: 'chef',
        profileName: 'Chef de chantier',
        allWorksites: false,
      },
      {
        userId: 'u',
        firstName: 'Mohamed',
        lastName: 'Ayari',
        profileId: 'lead',
        profileName: 'Chef de projet',
        allWorksites: true,
      },
    ]);
    expect(prisma.userAccess.findMany.mock.calls[0]?.[0].where).toEqual({
      OR: [{ allWorksites: true }, { worksites: { some: { worksiteId: 'ws' } } }],
    });
    expect(prisma.user.findMany.mock.calls[0]?.[0].where).toEqual({
      id: { in: ['u', 'gone'] },
      active: true,
    });
  });

  it('keeps only the organization’s profiles', async () => {
    prisma.accessProfile.findMany.mockResolvedValue([{ id: 'p' }]);
    await expect(repository.findProfileIds(['p', 'x'])).resolves.toEqual(['p']);
  });

  it('keeps only active accounts', async () => {
    prisma.user.findMany.mockResolvedValue([{ id: 'a' }]);

    await expect(repository.findActiveUserIds(['a', 'b'])).resolves.toEqual(['a']);
    expect(prisma.user.findMany.mock.calls[0]?.[0].where).toEqual({
      id: { in: ['a', 'b'] },
      active: true,
    });
  });

  it('moves the worksite into each member’s access with that profile, in one transaction', async () => {
    tx.userAccess.upsert.mockResolvedValue({ id: 'acc' });

    await repository.replaceMembers('org', 'ws', [{ userId: 'a', profileId: 'chef' }]);

    expect(tx.userAccessWorksite.deleteMany).toHaveBeenCalledWith({ where: { worksiteId: 'ws' } });
    expect(tx.userAccess.upsert).toHaveBeenCalledWith({
      where: { userId_profileId_allWorksites: { userId: 'a', profileId: 'chef', allWorksites: false } },
      create: { organizationId: 'org', userId: 'a', profileId: 'chef', allWorksites: false },
      update: {},
    });
    expect(tx.userAccessWorksite.create).toHaveBeenCalledWith({
      data: { organizationId: 'org', accessId: 'acc', worksiteId: 'ws' },
    });
  });

  it('narrows to the worksites the viewer sees, and by status unless one worksite is named', async () => {
    prisma.worksite.findMany.mockResolvedValue([]);

    await repository.findVisible({ worksiteIds: ['a', 'b'] });
    await repository.findVisible({ worksiteIds: 'all', id: 'ws' });
    await repository.findVisible({ worksiteIds: ['a'], id: 'ws' });

    expect(prisma.worksite.findMany.mock.calls[0]?.[0].where).toEqual({
      deletedAt: null,
      status: { in: ['upcoming', 'in_progress'] },
      AND: [{ id: { in: ['a', 'b'] } }],
    });
    expect(prisma.worksite.findMany.mock.calls[1]?.[0].where).toEqual({ deletedAt: null, id: 'ws' });
    // One worksite named outside the viewer's: still narrowed, so not found.
    expect(prisma.worksite.findMany.mock.calls[2]?.[0].where).toEqual({
      deletedAt: null,
      id: 'ws',
      AND: [{ id: { in: ['a'] } }],
    });
  });

  it('rebuilds each worksite’s planning with its progress', async () => {
    prisma.worksite.findMany.mockResolvedValue([
      {
        id: 'ws',
        code: 'C',
        name: 'N',
        client: { displayName: 'Client' },
        plannedStartDate: new Date('2026-01-01T00:00:00Z'),
        plannedEndDate: null,
        _count: { accessScopes: 3 },
        worksiteTasks: [
          {
            id: 'p',
            parentId: null,
            level: 'phase',
            label: 'P',
            isControl: false,
            plannedStart: null,
            plannedEnd: null,
            progress: 0,
            _count: { contractItems: 0 },
          },
          {
            id: 's',
            parentId: 'p',
            level: 'subtask',
            label: 'S',
            isControl: true,
            plannedStart: new Date('2026-01-02T00:00:00Z'),
            plannedEnd: new Date('2026-01-03T00:00:00Z'),
            progress: 40,
            _count: { contractItems: 1 },
          },
        ],
      },
    ]);

    const [worksite] = await repository.findVisible({ worksiteIds: 'all' });

    expect(worksite).toMatchObject({
      client: 'Client',
      plannedStartDate: '2026-01-01',
      plannedEndDate: null,
      memberCount: 3,
    });
    expect(worksite?.tasks[0]?.children[0]).toMatchObject({
      progress: 40,
      progressFromQuantities: true,
      plannedStart: '2026-01-02',
      isControl: true,
    });
  });
});
