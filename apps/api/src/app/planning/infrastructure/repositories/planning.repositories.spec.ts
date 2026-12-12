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
  const quantityEntry = { groupBy: vi.fn() };
  // The facts' other sources (docs/33): nothing unless a test says so.
  const [timesheet, controlCheck, taskCompletion] = [{ groupBy: vi.fn() }, { groupBy: vi.fn() }, { groupBy: vi.fn() }];
  const repository = new WorksitePlanRepository({
    worksite,
    worksiteTask,
    taskContractItem,
    quantityEntry,
    timesheet,
    controlCheck,
    taskCompletion,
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
    [timesheet, controlCheck, taskCompletion].forEach((source) => source.groupBy.mockResolvedValue([]));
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
        _count: { contractItems: 0, children: 2 },
        contractItems: [],
        completions: [],
        requalify: false,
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
        _count: { contractItems: 0, children: 0 },
        contractItems: [],
        completions: [],
        requalify: false,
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
        _count: { contractItems: 2, children: 0 },
        contractItems: [],
        completions: [],
        requalify: false,
        controlChecks: [
          { result: 'refused', checkedAt: new Date('2026-02-02T08:00:00Z'), checkedByLabel: 'Sami', comment: 'Plaque trop basse', clockAdjusted: true, _count: { photos: 3 } },
        ],
      },
    ]);
    quantityEntry.groupBy.mockResolvedValue([]);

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
    expect([phase?.progressBy, phase?.children[0]?.progressBy, phase?.children[1]?.progressBy]).toEqual(['children', 'control', 'control']);
  });

  it('reads no fact on a worksite without a planning', async () => {
    worksiteTask.findMany.mockResolvedValue([]);
    await expect(repository.findTree('ws')).resolves.toEqual([]);
    for (const source of [quantityEntry, timesheet, controlCheck, taskCompletion]) {
      expect(source.groupBy).not.toHaveBeenCalled();
    }
  });

  it('says where each lowest line’s progress comes from, with its figures and its box', async () => {
    const lowest = (id: string, over: object) => ({
      id,
      worksiteId: 'ws',
      parentId: null,
      level: 'task',
      label: id,
      isControl: false,
      plannedStart: null,
      plannedEnd: null,
      _count: { contractItems: 0, children: 0 },
      contractItems: [],
      completions: [],
      requalify: false,
      controlChecks: [],
      ...over,
    });
    const share = (id: string, planned: string, unit: string, origin = 'contract') => ({ id, plannedQuantity: new Prisma.Decimal(planned), contractItem: { unit, origin } });
    const at = new Date('2026-12-07T09:00:00Z');
    worksiteTask.findMany.mockResolvedValue([
      lowest('measured', { _count: { contractItems: 2, children: 0 }, contractItems: [share('s1', '100', 't'), share('s2', '50.5', 't')] }),
      lowest('mixed', { _count: { contractItems: 2, children: 0 }, contractItems: [share('s3', '10', 't'), share('s4', '3', 'm3')] }),
      lowest('own', { _count: { contractItems: 1, children: 0 }, contractItems: [share('s5', '120', 'ml', 'task')] }),
      lowest('done', { completions: [{ id: 'e2', kind: 'done', at, byLabel: 'Ali B.' }] }),
      lowest('taken', { completions: [{ id: 'e0', kind: 'done', at, byLabel: null }] }),
      lowest('reopened', { completions: [{ id: 'e3', kind: 'reopened', at, byLabel: 'Sami' }] }),
      lowest('requalify', { requalify: true }),
      lowest('never', {}),
    ]);
    // What each share recorded; then the first day of each, for the actual start.
    quantityEntry.groupBy
      .mockResolvedValueOnce([
        { taskContractItemId: 's1', _sum: { quantity: new Prisma.Decimal('40') } },
        { taskContractItemId: 's2', _sum: { quantity: new Prisma.Decimal('10.25') } },
      ])
      .mockResolvedValueOnce([{ worksiteId: 'ws', taskContractItemId: 's2', _min: { doneOn: new Date('2026-12-03T00:00:00Z') } }]);

    const lines = Object.fromEntries((await repository.findTree('ws')).map((task) => [task.id, task]));

    expect(quantityEntry.groupBy.mock.calls[0]![0].where).toEqual({ taskContractItemId: { in: ['s1', 's2', 's3', 's4', 's5'] } });
    expect([lines.measured?.actualStart, lines.never?.actualStart]).toEqual(['2026-12-03', null]);
    expect(lines.measured).toMatchObject({ progressBy: 'quantities', measure: { planned: 150.5, done: 50.25, unit: 't', ownMeasure: false }, completionId: null });
    // Its own quantity (docs/27): said, for whoever plans without reading the schedule.
    expect(lines.own).toMatchObject({ progressBy: 'quantities', measure: { planned: 120, done: 0, unit: 'ml', ownMeasure: true } });
    expect(lines.mixed).toMatchObject({ progressBy: 'quantities', measure: null });
    expect(lines.done).toMatchObject({ progressBy: 'done', measure: null, doneAt: '2026-12-07T09:00:00.000Z', doneByLabel: 'Ali B.', completionId: 'e2' });
    expect(lines.taken).toMatchObject({ progressBy: 'done', doneAt: '2026-12-07T09:00:00.000Z', doneByLabel: null, completionId: 'e0' });
    expect(lines.reopened).toMatchObject({ progressBy: 'done', doneAt: null, doneByLabel: null, completionId: 'e3' });
    expect(lines.requalify).toMatchObject({ progressBy: 'requalify', doneAt: null, completionId: null });
    expect(lines.never).toMatchObject({ progressBy: 'done', measure: null, doneAt: null, doneByLabel: null, completionId: null });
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
  // Its progress is entered through the box (docs/27): completion.repository.
  it('deletes the whole plan of a worksite', async () => {
    await expect(repository.deleteAll('ws')).resolves.toBe('deleted');
    expect(worksiteTask.deleteMany).toHaveBeenCalledWith({ where: { worksiteId: 'ws' } });
  });
});
