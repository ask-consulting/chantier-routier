import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlanNodeLevel } from '@chantia/shared';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { NewTask } from '../../domain/plan-tree';
import { PlanSourceRepository } from './plan-source.repository';
import { WorksitePlanRepository } from './worksite-plan.repository';

describe('PlanSourceRepository', () => {
  const planTemplate = { findUnique: vi.fn() };
  const organizationPlan = { findUnique: vi.fn() };
  const repository = new PlanSourceRepository({
    planTemplate,
    organizationPlan,
  } as unknown as TenantPrismaClient);

  const row = (id: string, parentId: string | null, translations: object[]) => ({
    id,
    parentId,
    code: `code-${id}`,
    isControl: id === 'b',
    startPercent: id === 'a' ? 10 : null,
    durationPercent: id === 'a' ? 20 : null,
    translations,
  });

  beforeEach(() => vi.resetAllMocks());

  it('takes the asked language, then French, then the code, line by line', async () => {
    planTemplate.findUnique.mockResolvedValue({
      nodes: [
        row('a', null, [
          { locale: 'fr', label: 'Fondations' },
          { locale: 'ar', label: 'الأساسات' },
        ]),
        row('b', 'a', [{ locale: 'fr', label: 'Réception' }]),
        row('c', 'a', []),
      ],
    });

    const plan = await repository.findTemplate('tpl', 'ar');

    expect(plan?.nodes[0]?.label).toBe('الأساسات');
    expect(plan?.nodes[0]?.children[0]).toMatchObject({ label: 'Réception', isControl: true });
    expect(plan?.nodes[0]?.children[1]?.label).toBe('code-c');
    expect(plan?.nodes[0]).toMatchObject({ code: 'code-a', startPercent: 10, durationPercent: 20 });
  });

  it('reads an organization’s plan, without reference codes', async () => {
    organizationPlan.findUnique.mockResolvedValue({
      nodes: [
        {
          id: 'p',
          parentId: null,
          label: 'Phase',
          isControl: false,
          startPercent: 0,
          durationPercent: 50,
        },
      ],
    });

    const plan = await repository.findOrganizationPlan('plan-1');

    expect(plan?.nodes[0]).toEqual({
      label: 'Phase',
      isControl: false,
      code: null,
      startPercent: 0,
      durationPercent: 50,
      children: [],
    });
  });

  it('answers null for what does not exist', async () => {
    planTemplate.findUnique.mockResolvedValue(null);
    organizationPlan.findUnique.mockResolvedValue(null);

    await expect(repository.findTemplate('x', 'fr')).resolves.toBeNull();
    await expect(repository.findOrganizationPlan('x')).resolves.toBeNull();
  });
});

describe('WorksitePlanRepository', () => {
  const deleteMany = vi.fn();
  const tx = { $queryRaw: vi.fn(), worksiteTask: { count: vi.fn(), createMany: vi.fn(), deleteMany } };
  const worksite = { findFirst: vi.fn() };
  const worksiteTask = {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    deleteMany,
    updateMany: vi.fn(),
  };
  const taskContractItem = { count: vi.fn() };
  const repository = new WorksitePlanRepository({
    worksite,
    worksiteTask,
    taskContractItem,
    $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  } as unknown as TenantPrismaClient);
  const line: NewTask = {
    id: 't',
    parentId: null,
    level: PlanNodeLevel.PHASE,
    label: 'x',
    sortOrder: 1,
    isControl: false,
    sourceCode: null,
    plannedStart: '2026-01-02',
    plannedEnd: null,
  };

  beforeEach(() => {
    vi.resetAllMocks();
    // The worksite seen, and its lock: in progress unless a test says otherwise.
    worksite.findFirst.mockResolvedValue({ organizationId: 'org' });
    tx.$queryRaw.mockResolvedValue([{ status: 'in_progress' }]);
  });

  it('ignores a deleted worksite and gives days', async () => {
    worksite.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
      plannedStartDate: new Date('2026-01-01T00:00:00Z'),
      plannedEndDate: null,
    });

    await expect(repository.findPeriod('x')).resolves.toBeNull();
    await expect(repository.findPeriod('ws')).resolves.toEqual({ start: '2026-01-01', end: null });
    expect(worksite.findFirst.mock.calls[0]?.[0].where).toEqual({ id: 'x', deletedAt: null });
  });

  it('rebuilds the tree', async () => {
    worksiteTask.findMany.mockResolvedValue([
      {
        id: 'p',
        worksiteId: 'ws',
        parentId: null,
        level: 'phase',
        label: 'P',
        isControl: false,
        plannedStart: null,
        plannedEnd: null,
        _count: { contractItems: 0 },
        controlChecks: [],
      },
      {
        id: 'c',
        worksiteId: 'ws',
        parentId: 'p',
        level: 'task',
        label: 'C',
        isControl: true,
        plannedStart: null,
        plannedEnd: null,
        _count: { contractItems: 0 },
        controlChecks: [],
      },
      {
        id: 't',
        worksiteId: 'ws',
        parentId: 'p',
        level: 'task',
        label: 'T',
        isControl: true,
        plannedStart: new Date('2026-02-01T00:00:00Z'),
        plannedEnd: new Date('2026-02-03T00:00:00Z'),
        _count: { contractItems: 2 },
        controlChecks: [
          { result: 'refused', checkedAt: new Date('2026-02-02T08:00:00Z'), checkedByLabel: 'Sami', comment: 'Plaque trop basse', clockAdjusted: true, _count: { photos: 3 } },
        ],
      },
    ]);

    const [phase] = await repository.findTree('ws');
    expect(phase).toMatchObject({ progressFromQuantities: false });

    expect(phase?.children[1]).toMatchObject({
      id: 't',
      plannedStart: '2026-02-01',
      plannedEnd: '2026-02-03',
      progressFromQuantities: true,
      lastCheck: { result: 'refused', checkedAt: '2026-02-02T08:00:00.000Z', checkedByLabel: 'Sami', comment: 'Plaque trop basse', photoCount: 3, clockAdjusted: true },
    });
    // A control never checked: null; a line that is no control: no field at all.
    expect(phase?.children[0]?.lastCheck).toBeNull();
    expect(phase).not.toHaveProperty('lastCheck');
  });

  it('writes the lines when the worksite has none', async () => {
    tx.worksiteTask.count.mockResolvedValue(0);

    await expect(repository.createIfEmpty('org', 'ws', [line])).resolves.toBe('created');

    const [row] = tx.worksiteTask.createMany.mock.calls[0]![0].data;
    expect(row).toMatchObject({ organizationId: 'org', worksiteId: 'ws', plannedEnd: null });
    expect(row.plannedStart).toEqual(new Date('2026-01-02T00:00:00.000Z'));
    expect(tx.$queryRaw).toHaveBeenCalledOnce();
    // The lock names the company: raw SQL escapes the tenant filter.
    const [sql, ...args] = tx.$queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toContain('"organization_id" = ?::uuid FOR UPDATE');
    expect(args).toEqual(['ws', 'org']);
  });

  it('writes nothing over an existing planning', async () => {
    tx.worksiteTask.count.mockResolvedValue(3);

    await expect(repository.createIfEmpty('org', 'ws', [line])).resolves.toBe('exists');
    expect(tx.worksiteTask.createMany).not.toHaveBeenCalled();
  });

  it('writes no planning, nor deletes one, on a completed worksite — read under its lock', async () => {
    tx.$queryRaw.mockResolvedValue([{ status: 'completed' }]);
    await expect(repository.createIfEmpty('org', 'ws', [line])).resolves.toBe('completed');
    await expect(repository.deleteAll('ws')).resolves.toBe('completed');
    expect(tx.worksiteTask.createMany).not.toHaveBeenCalled();
    expect(deleteMany).not.toHaveBeenCalled();
    const [sql] = tx.$queryRaw.mock.calls[1] as [TemplateStringsArray];
    expect(sql.join('?')).toContain('FOR NO KEY UPDATE');

    tx.$queryRaw.mockResolvedValue([]);
    await expect(repository.deleteAll('ws')).resolves.toBe('unknown');
    worksite.findFirst.mockResolvedValue(null);
    await expect(repository.deleteAll('ws')).resolves.toBe('unknown');
  });

  it('knows whether a line has lines under it', async () => {
    worksiteTask.findFirst
      .mockResolvedValueOnce({ worksiteId: 'ws', worksite: { status: 'in_progress' }, _count: { children: 2 } })
      .mockResolvedValueOnce({ worksiteId: 'ws', worksite: { status: 'completed' }, _count: { children: 0 } })
      .mockResolvedValueOnce(null);

    await expect(repository.findTaskShape('a')).resolves.toEqual({
      hasChildren: true,
      worksiteId: 'ws',
      worksiteCompleted: false,
    });
    await expect(repository.findTaskShape('b')).resolves.toEqual({
      hasChildren: false,
      worksiteId: 'ws',
      worksiteCompleted: true,
    });
    await expect(repository.findTaskShape('c')).resolves.toBeNull();
  });

  it('keeps a planning the contract holds on to — any key holding it a 409 too — and rethrows anything else', async () => {
    const restricted = new Prisma.PrismaClientKnownRequestError('restrict', {
      code: 'P2003',
      clientVersion: 'test',
      meta: { modelName: 'WorksiteTask', constraint: 'fk_task_contract_items_worksite_tasks' },
    });
    worksiteTask.deleteMany.mockRejectedValueOnce(restricted);
    await expect(repository.deleteAll('ws')).resolves.toBe('contractItems');

    worksiteTask.deleteMany.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('restrict', {
        code: 'P2003',
        clientVersion: 'test',
        meta: { modelName: 'WorksiteTask', constraint: 'fk_expenses_worksite_tasks' },
      }),
    );
    await expect(repository.deleteAll('ws')).resolves.toBe('expenses');

    const other = new Prisma.PrismaClientKnownRequestError('other', {
      code: 'P2003',
      clientVersion: 'test',
      meta: { modelName: 'WorksiteTask', constraint: 'fk_something_else' },
    });
    worksiteTask.deleteMany.mockRejectedValueOnce(other);
    await expect(repository.deleteAll('ws')).resolves.toBe('records');

    const broken = new Error('connection lost');
    worksiteTask.deleteMany.mockRejectedValueOnce(broken);
    await expect(repository.deleteAll('ws')).rejects.toBe(broken);
  });

  // A line's label and dates change under the worksite's lock: planning-edit-http.int.
  it('deletes and sets the progress by what the caller can see', async () => {
    await expect(repository.deleteAll('ws')).resolves.toBe('deleted');
    worksiteTask.updateMany.mockResolvedValueOnce({ count: 1 });
    await repository.updateProgress('t', 60);

    expect(worksiteTask.deleteMany).toHaveBeenCalledWith({ where: { worksiteId: 'ws' } });
    expect(worksiteTask.updateMany.mock.calls[0]?.[0]).toEqual({
      where: { id: 't', contractItems: { none: {} } },
      data: { progress: 60 },
    });
  });

  it('writes no entered progress on a line linked to contract items, in the same statement', async () => {
    worksiteTask.updateMany.mockResolvedValueOnce({ count: 0 });
    taskContractItem.count.mockResolvedValueOnce(2);
    await expect(repository.updateProgress('t', 60)).resolves.toBe('fromQuantities');
  });

  it('writes on the value read only, and says when it is no longer the line’s', async () => {
    worksiteTask.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(repository.updateProgress('t', 60, 40)).resolves.toBe('done');
    expect(worksiteTask.updateMany.mock.lastCall?.[0]).toEqual({ where: { id: 't', contractItems: { none: {} }, progress: 40 }, data: { progress: 60 } });
    worksiteTask.updateMany.mockResolvedValueOnce({ count: 0 });
    taskContractItem.count.mockResolvedValueOnce(0);
    await expect(repository.updateProgress('t', 60, 40)).resolves.toBe('changed');
  });
});
