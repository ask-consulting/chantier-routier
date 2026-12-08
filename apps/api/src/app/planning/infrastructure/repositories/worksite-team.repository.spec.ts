import { Prisma } from '@prisma/client';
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
  quantityEntry: { groupBy: vi.fn() },
  $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
};
/** Identity's directory: names come from it, never from its tables. */
const accounts = { activeNames: vi.fn() };
const repository = new WorksiteTeamRepository(prisma as unknown as TenantPrismaClient, accounts);

beforeEach(() => vi.resetAllMocks());

describe('WorksiteTeamRepository', () => {
  it('names whoever an access covers the worksite for — its own team first — and nothing more', async () => {
    prisma.userAccess.findMany.mockResolvedValue([
      { userId: 'u', allWorksites: true, profile: { id: 'lead', name: 'Chef de projet' } },
      { userId: 'u', allWorksites: false, profile: { id: 'chef', name: 'Chef de chantier' } },
      { userId: 'gone', allWorksites: false, profile: { id: 'chef', name: 'Chef de chantier' } },
    ]);
    accounts.activeNames.mockResolvedValue([{ id: 'u', firstName: 'Mohamed', lastName: 'Ayari' }]);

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
    // The names are asked of identity, for the accounts the accesses name.
    expect(accounts.activeNames).toHaveBeenCalledWith(['u', 'u', 'gone'], { staffOnly: false });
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
            requalify: false,
            _count: { contractItems: 0, children: 1 },
            contractItems: [],
            completions: [],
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
            requalify: false,
            _count: { contractItems: 1, children: 0 },
            contractItems: [{ id: 'sh', plannedQuantity: new Prisma.Decimal('10'), contractItem: { unit: 't' } }],
            completions: [],
          },
          {
            id: 'd',
            parentId: 'p',
            level: 'subtask',
            label: 'D',
            isControl: false,
            plannedStart: null,
            plannedEnd: null,
            progress: 100,
            requalify: false,
            _count: { contractItems: 0, children: 0 },
            contractItems: [],
            completions: [{ id: 'e1', kind: 'done', at: new Date('2026-01-02T10:00:00Z'), byLabel: 'Sami' }],
          },
        ],
      },
    ]);

    prisma.quantityEntry.groupBy.mockResolvedValue([{ taskContractItemId: 'sh', _sum: { quantity: new Prisma.Decimal('4') } }]);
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
      progressBy: 'control',
    });
    // Each line's box, read as the plan reads it (docs/27): the screen marks it from here.
    expect(prisma.quantityEntry.groupBy.mock.calls[0]![0].where).toEqual({ taskContractItemId: { in: ['sh'] } });
    expect(worksite?.tasks[0]).toMatchObject({ progressBy: 'children', completionId: null });
    expect(worksite?.tasks[0]?.children[1]).toMatchObject({ progressBy: 'done', doneAt: '2026-01-02T10:00:00.000Z', doneByLabel: 'Sami', completionId: 'e1', measure: null });
  });
});
