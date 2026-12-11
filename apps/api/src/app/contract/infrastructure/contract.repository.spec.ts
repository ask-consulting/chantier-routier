import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ActivityLog } from '@shared/activity/activity-log';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { PLAN_EDIT_ERRORS } from '@chantia/shared';
import {
  ContractItemNumberTakenException,
  ContractItemRemovedException,
  ScheduleClosedException,
  ShareMeasuredException,
  ShareRemovedException,
  WorksiteCompletedException,
} from '../domain/contract.exceptions';
import { ContractImportRejectedException } from '../domain/contract-import.exceptions';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { ContractRepository } from './contract.repository';

const decimal = (value: number) => new Prisma.Decimal(value);
const row = {
  id: 'ci-1',
  organizationId: 'org-1',
  worksiteId: 'ws-1',
  number: '3.2.1',
  label: 'Grave',
  unit: 'm3',
  unitPrice: 42_000n,
  contractQuantity: decimal(1000),
  origin: 'contract',
  position: 1,
  deletedAt: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  tasks: [
    { id: 's-1', plannedQuantity: decimal(600) },
    { id: 's-2', plannedQuantity: decimal(400.5) },
  ],
};

const tx = {
  taskContractItem: { deleteMany: vi.fn(), upsert: vi.fn(), findMany: vi.fn(), count: vi.fn(), findUniqueOrThrow: vi.fn() },
  measurementLine: { count: vi.fn(async () => 0) },
  contractItem: { updateMany: vi.fn(), aggregate: vi.fn(), create: vi.fn(), findFirst: vi.fn() },
  quantityEntry: { create: vi.fn(), groupBy: vi.fn(), findFirstOrThrow: vi.fn(), update: vi.fn(), count: vi.fn() },
  quantityCorrection: { create: vi.fn() },
  // The task, read again under its lock: there unless a test says otherwise.
  worksiteTask: { updateMany: vi.fn(), findFirst: vi.fn(), count: vi.fn(async () => 1) },
  // The box's latest event: none unless a test says so.
  taskCompletion: { findFirst: vi.fn(async (): Promise<{ kind: string } | null> => null) },
  $queryRaw: vi.fn(),
};

/** The raw statements, by what they lock: the worksite's status, the items held, or nothing to return. */
function rawAnswers(worksiteStatus = 'in_progress') {
  return async (sql: TemplateStringsArray, ...args: unknown[]) => {
    const text = sql.join('?');
    if (text.includes('"public"."worksites"')) {
      return [{ status: worksiteStatus }];
    }
    if (text.includes('"public"."contract_items"') && text.includes('FOR SHARE') && Array.isArray(args[0])) {
      return (args[0] as string[]).map((id) => ({ id }));
    }
    return [];
  };
}
const prisma = {
  contractSection: { findMany: vi.fn() },
  contractItem: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    aggregate: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn(),
  },
  worksiteTask: { findFirst: vi.fn() },
  taskContractItem: { findMany: vi.fn(), findFirst: vi.fn() },
  quantityEntry: { groupBy: vi.fn(), findMany: vi.fn() },
  $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
};
const repository = new ContractRepository(prisma as unknown as TenantPrismaClient);

const clash = (target: unknown) =>
  new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'test', meta: { target } });

const measured = () =>
  new Prisma.PrismaClientKnownRequestError('fk', {
    code: 'P2003',
    clientVersion: 'test',
    meta: { constraint: 'fk_quantity_entries_task_contract_items' },
  });

beforeEach(() => {
  vi.clearAllMocks();
  prisma.quantityEntry.groupBy.mockResolvedValue([]);
  tx.quantityEntry.groupBy.mockResolvedValue([]);
  tx.taskContractItem.findMany.mockResolvedValue([]);
  // An open worksite, unless a test says otherwise.
  tx.$queryRaw.mockReset().mockImplementation(rawAnswers());
  tx.worksiteTask.findFirst.mockResolvedValue({ worksiteId: 'ws-1' });
  // A share still there (1), and no task with a quantity of its own (docs/27).
  tx.taskContractItem.count.mockImplementation(async (args?: { where?: { contractItem?: unknown } }) => (args?.where?.contractItem ? 0 : 1));
  tx.contractItem.findFirst.mockResolvedValue({ organizationId: 'org-1', worksiteId: 'ws-1' });
  tx.quantityEntry.count.mockResolvedValue(0);
  tx.taskContractItem.findUniqueOrThrow.mockResolvedValue({ contractItemId: 'ci-1' });
});

/** The raw locks taken, in order: the table, then the id locked. */
const lockedRows = () =>
  tx.$queryRaw.mock.calls.map((call) => {
    const text = (call[0] as string[]).join('?');
    return `${/"public"\."(\w+)"/.exec(text)?.[1]}:${String(call[1])}${text.includes('FOR UPDATE') ? ':update' : ':share'}`;
  });

describe('ContractRepository', () => {
  it('values an item once and adds up how much the tasks share — over the contract, said', async () => {
    prisma.contractItem.findMany.mockResolvedValueOnce([row]);
    prisma.quantityEntry.groupBy.mockResolvedValueOnce([
      { taskContractItemId: 's-1', _sum: { quantity: decimal(200.25) } },
      { taskContractItemId: 's-2', _sum: { quantity: decimal(30) } },
    ]);
    const [item] = await repository.listItems('ws-1');

    expect(item?.done).toBe(230.25);
    expect(prisma.quantityEntry.groupBy.mock.calls[0]?.[0].where).toEqual({ taskContractItemId: { in: ['s-1', 's-2'] } });

    expect(item).toMatchObject({ unitPrice: 42_000, contractQuantity: 1000, contractValue: 42_000_000 });
    expect(item).toMatchObject({ allocated: 1000.5, overAllocated: true });
    expect(prisma.contractItem.findMany.mock.calls[0]?.[0].where).toEqual({ worksiteId: 'ws-1', deletedAt: null, origin: { not: 'task' } });
  });

  it('reads the chapters of a worksite in order, without a date nor a company', async () => {
    prisma.contractSection.findMany.mockResolvedValueOnce([{ id: 's', number: 'A', label: 'Chaussées', position: 1 }]);
    expect(await repository.listSections('ws-1')).toEqual([{ id: 's', number: 'A', label: 'Chaussées', position: 1 }]);
    expect(prisma.contractSection.findMany).toHaveBeenCalledWith({
      where: { worksiteId: 'ws-1' },
      select: { id: true, number: true, label: true, position: true },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
  });

  it('places a new item after the last one, deleted ones included', async () => {
    tx.contractItem.aggregate.mockResolvedValueOnce({ _max: { position: 7 } });
    tx.contractItem.create.mockResolvedValueOnce({ ...row, tasks: [] });
    await repository.createItem('org-1', 'ws-1', { number: '3.2.1', label: 'Grave', unit: 'm3', unitPrice: 42_000, contractQuantity: 1000 });

    expect(tx.contractItem.aggregate.mock.calls[0]?.[0].where).toEqual({ worksiteId: 'ws-1' });
    expect(tx.contractItem.create.mock.calls[0]?.[0].data).toMatchObject({ position: 8, unitPrice: 42_000n });
  });

  it('adds no item, typed or imported, and records no quantity on a completed worksite — read under its lock', async () => {
    const closed = () => tx.$queryRaw.mockResolvedValueOnce([{ status: 'completed' }]);
    const line = { row: 2, number: '1', label: 'Grave', unit: 'm3', contractQuantity: 1, sectionKey: null };

    closed();
    await expect(
      repository.createItem('org-1', 'ws-1', { number: '1', label: 'Grave', unit: 'm3', contractQuantity: 1 }),
    ).rejects.toMatchObject({ fieldErrors: [expect.objectContaining({ field: 'number', code: 'form.errors.scheduleClosed' })] });
    closed();
    await expect(repository.createItems('org-1', 'ws-1', [line], [])).rejects.toBeInstanceOf(ScheduleClosedException);
    closed();
    await expect(
      repository.recordQuantity(
        'org-1',
        { id: 's-1', taskId: 't-1', contractItemId: 'ci-1', worksiteId: 'ws-1', worksiteCompleted: false, worksiteStartsOn: null },
        { doneOn: '2026-12-04', quantity: 1, pkStartM: null, pkEndM: null, note: null },
        'u-1',
      ),
    ).rejects.toBeInstanceOf(WorksiteCompletedException);

    const lock = (tx.$queryRaw.mock.calls[0]?.[0] as string[]).join('?');
    expect(lock).toContain('"worksites"');
    expect(lock).toContain('"organization_id"');
    expect(lock).toContain('FOR SHARE');
    expect(tx.contractItem.create).not.toHaveBeenCalled();
    expect(tx.quantityEntry.create).not.toHaveBeenCalled();
  });

  it('says a number is taken, by the index or by its columns — and nothing else', async () => {
    tx.contractItem.updateMany.mockRejectedValueOnce(clash('uq_contract_items_worksite_id_number'));
    await expect(repository.updateItem('org-1', 'ci-1', { number: '1' }, false)).rejects.toBeInstanceOf(ContractItemNumberTakenException);
    tx.contractItem.updateMany.mockRejectedValueOnce(clash(['worksite_id', 'number']));
    await expect(repository.updateItem('org-1', 'ci-1', { number: '1' }, false)).rejects.toBeInstanceOf(ContractItemNumberTakenException);
    const other = clash(['id']);
    tx.contractItem.updateMany.mockRejectedValueOnce(other);
    await expect(repository.updateItem('org-1', 'ci-1', { number: '1' }, false)).rejects.toBe(other);
  });

  it('freezes a measured item’s price, counted under the locks: the worksite, its tasks, then the item', async () => {
    tx.taskContractItem.findMany.mockResolvedValueOnce([{ taskId: 't-2' }, { taskId: 't-1' }]).mockResolvedValueOnce([{ taskId: 't-1' }, { taskId: 't-2' }]);
    tx.quantityEntry.count.mockResolvedValueOnce(3);
    await expect(repository.updateItem('org-1', 'ci-1', { unitPrice: 5 }, true)).resolves.toBeNull();
    expect(lockedRows()).toEqual(['worksites:ws-1:share', 'worksite_tasks:t-1:update', 'worksite_tasks:t-2:update', 'contract_items:ci-1:update']);
    expect(tx.quantityEntry.count).toHaveBeenCalledWith({ where: { share: { contractItemId: 'ci-1' } } });
    expect(tx.contractItem.updateMany).not.toHaveBeenCalled();
    // Raw SQL: the company named, as the tenant filter does not reach it.
    expect(tx.$queryRaw.mock.calls.every((call) => call[2] === 'org-1')).toBe(true);
  });

  it('changes a price nothing measured, and reweighs every task carrying the item', async () => {
    tx.taskContractItem.findMany
      .mockResolvedValueOnce([{ taskId: 't-2' }, { taskId: 't-1' }])
      .mockResolvedValueOnce([{ taskId: 't-2' }, { taskId: 't-1' }])
      .mockResolvedValue([{ id: 's-1', plannedQuantity: decimal(10), contractItem: { unitPrice: 5n } }]);
    tx.quantityEntry.groupBy.mockResolvedValue([{ taskContractItemId: 's-1', _sum: { quantity: decimal(4) } }]);
    tx.contractItem.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.contractItem.findFirst.mockResolvedValueOnce({ ...row, tasks: [] });

    await repository.updateItem('org-1', 'ci-1', { unitPrice: 5 }, true);

    expect(tx.contractItem.updateMany.mock.calls[0]?.[0].where).toEqual({ id: 'ci-1', deletedAt: null, origin: { not: 'task' } });
    expect(tx.worksiteTask.updateMany).toHaveBeenCalledWith({ where: { id: 't-1' }, data: { progress: 40 } });
    expect(tx.worksiteTask.updateMany).toHaveBeenCalledWith({ where: { id: 't-2' }, data: { progress: 40 } });
  });

  it('starts an item’s change over when a task was linked under it, and gives up after three rounds', async () => {
    tx.taskContractItem.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([{ taskId: 't-9' }]);
    tx.taskContractItem.findMany.mockResolvedValueOnce([{ taskId: 't-9' }]).mockResolvedValueOnce([{ taskId: 't-9' }]);
    tx.contractItem.updateMany.mockResolvedValueOnce({ count: 1 });
    prisma.contractItem.findFirst.mockResolvedValueOnce({ ...row, tasks: [] });
    await expect(repository.updateItem('org-1', 'ci-1', { label: 'x' }, false)).resolves.not.toBeNull();
    // The second round held the new task before the item.
    expect(lockedRows().filter((lock) => lock.startsWith('worksite_tasks'))).toEqual(['worksite_tasks:t-9:update']);

    vi.clearAllMocks();
    let moving = 0;
    tx.taskContractItem.findMany.mockImplementation(async () => [{ taskId: `t-${(moving += 1)}` }]);
    await expect(repository.updateItem('org-1', 'ci-1', { label: 'x' }, false)).rejects.toBeInstanceOf(StaleEditException);
    // Every round read its tasks twice: three rounds, then the 409.
    expect(tx.taskContractItem.findMany).toHaveBeenCalledTimes(6);
    expect(tx.contractItem.updateMany).not.toHaveBeenCalled();
    tx.taskContractItem.findMany.mockReset().mockResolvedValue([]);
  });

  it('records a quantity and writes the task’s progress in the same transaction', async () => {
    tx.quantityEntry.create.mockResolvedValueOnce({
      id: 'q-1',
      worksiteId: 'ws-1',
      taskContractItemId: 's-1',
      doneOn: new Date('2026-12-04T00:00:00Z'),
      quantity: decimal(230),
      pkStartM: 1200,
      pkEndM: 1650,
      note: null,
      enteredById: 'u-1',
      createdAt: new Date('2026-12-04T09:00:00Z'),
      share: { taskId: 't-1', contractItemId: 'ci-1' },
      _count: { corrections: 0 },
    });
    tx.taskContractItem.findMany.mockResolvedValueOnce([
      { id: 's-1', plannedQuantity: decimal(1000), contractItem: { unitPrice: 0n } },
    ]);
    tx.quantityEntry.groupBy.mockResolvedValueOnce([{ taskContractItemId: 's-1', _sum: { quantity: decimal(230) } }]);
    tx.taskContractItem.findUniqueOrThrow.mockResolvedValueOnce({ task: { label: 'Bordures' }, contractItem: { label: 'Bordures T2', unit: 'ml' } });
    const told = vi.spyOn(ActivityLog, 'record').mockResolvedValue();
    const entry = await repository.recordQuantity(
      'org-1',
      { id: 's-1', taskId: 't-1', contractItemId: 'ci-1', worksiteId: 'ws-1', worksiteCompleted: false, worksiteStartsOn: null },
      { doneOn: '2026-12-04', quantity: 230, pkStartM: 1200, pkEndM: 1650, note: null },
      'u-1',
    );

    expect(entry).toMatchObject({ doneOn: '2026-12-04', quantity: 230, taskId: 't-1', pkStartM: 1200 });
    // The worksite, the task, then the item, shared: its price waits for this entry.
    expect(lockedRows().slice(0, 3)).toEqual(['worksites:ws-1:share', 'worksite_tasks:t-1:update', 'contract_items:ci-1:share']);
    expect(tx.quantityEntry.create.mock.calls[0]?.[0].data).toMatchObject({ worksiteId: 'ws-1', taskContractItemId: 's-1' });
    expect(tx.worksiteTask.updateMany).toHaveBeenCalledWith({ where: { id: 't-1' }, data: { progress: 23 } });
    // The feed, in that transaction: how much of which line, where — never a price.
    expect(told).toHaveBeenCalledWith(tx, 'org-1', {
      worksiteId: 'ws-1',
      kind: 'quantity.recorded',
      occurredAt: new Date('2026-12-04T09:00:00Z'),
      actorId: 'u-1',
      task: { id: 't-1', label: 'Bordures' },
      subject: { id: 'ci-1', label: 'Bordures T2' },
      params: { quantity: 230, unit: 'ml', pkStartM: 1200, pkEndM: 1650 },
    });
  });

  it('leaves a progress with nothing to weigh as it was entered', async () => {
    prisma.taskContractItem.findMany.mockResolvedValueOnce([]);
    tx.taskContractItem.findMany.mockResolvedValueOnce([
      { id: 's-1', plannedQuantity: decimal(0), contractItem: { unitPrice: 0n } },
    ]);
    await repository.replaceShares('org-1', 't-1', [{ contractItemId: 'ci-1', plannedQuantity: 0 }]);
    // No progress written; only the mark « to requalify » goes, the task being measured now (docs/27).
    expect(tx.worksiteTask.updateMany.mock.calls).toEqual([[{ where: { id: 't-1', organizationId: 'org-1', requalify: true }, data: { requalify: false } }]]);
  });

  it('keeps the mark « to requalify » on a task left with no share', async () => {
    tx.taskContractItem.findMany.mockResolvedValueOnce([]);
    prisma.taskContractItem.findMany.mockResolvedValueOnce([]);
    await repository.replaceShares('org-1', 't-1', []);
    expect(tx.worksiteTask.updateMany).not.toHaveBeenCalled();
  });

  it('refuses to drop a share that carries quantities', async () => {
    tx.taskContractItem.deleteMany.mockRejectedValueOnce(measured());
    await expect(repository.replaceShares('org-1', 't-1', [])).rejects.toBeInstanceOf(ShareMeasuredException);
  });

  it('narrows the worksite’s quantities to a task or an item', async () => {
    prisma.quantityEntry.findMany.mockResolvedValueOnce([]);
    await repository.listQuantities('ws-1', { taskId: 't-1' });
    expect(prisma.quantityEntry.findMany.mock.calls[0]?.[0].where).toEqual({
      worksiteId: 'ws-1',
      share: { taskId: 't-1', contractItemId: undefined },
    });
  });

  it('deletes an item with no task on it, the item locked before the links are counted', async () => {
    tx.taskContractItem.count.mockResolvedValueOnce(0);
    tx.contractItem.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(repository.deleteItem('ci-1')).resolves.toBe('deleted');
    // The order every write keeps: the worksite, then (no task) the item.
    expect(lockedRows()).toEqual(['worksites:ws-1:share', 'contract_items:ci-1:update']);
    expect(tx.taskContractItem.count).toHaveBeenCalledWith({ where: { contractItemId: 'ci-1' } });
    expect(tx.contractItem.updateMany.mock.calls[0]?.[0].where).toEqual({ id: 'ci-1', deletedAt: null, origin: { not: 'task' } });

    tx.taskContractItem.count.mockResolvedValueOnce(2);
    await expect(repository.deleteItem('ci-1')).resolves.toBe('linked');
    expect(tx.contractItem.updateMany).toHaveBeenCalledTimes(1);

    tx.contractItem.findFirst.mockResolvedValueOnce(null);
    await expect(repository.deleteItem('ci-1')).resolves.toBe('missing');
  });

  it('keeps an item a statement keeps: a line adjusted, submitted or signed holds it on the schedule', async () => {
    tx.taskContractItem.count.mockResolvedValueOnce(0);
    tx.measurementLine.count.mockResolvedValueOnce(1);
    await expect(repository.deleteItem('ci-1')).resolves.toBe('inStatement');
    expect(tx.measurementLine.count).toHaveBeenCalledWith({ where: { contractItemId: 'ci-1' } });
    expect(tx.contractItem.updateMany).not.toHaveBeenCalled();
  });

  it('writes a task’s list under locks taken in one order: the worksite, the task, then its items', async () => {
    prisma.taskContractItem.findMany.mockResolvedValueOnce([]);
    await repository.replaceShares('org-1', 't-1', [
      { contractItemId: 'ci-1', plannedQuantity: 1 },
      { contractItemId: 'ci-2', plannedQuantity: 2 },
    ]);

    const locks = tx.$queryRaw.mock.calls.map(([sql]) => (sql as TemplateStringsArray).join('?'));
    expect(locks[0]).toContain('"worksites"');
    expect(locks[0]).toContain('FOR SHARE');
    expect(locks[1]).toContain('"worksite_tasks"');
    expect(locks[1]).toContain('FOR UPDATE');
    expect(locks[2]).toContain('"contract_items"');
    expect(locks[2]).toContain(`"deleted_at" IS NULL AND "origin" <> 'task' FOR SHARE`);
    // Every raw statement names the company.
    expect(locks.every((text) => text.includes('"organization_id" = ?::uuid'))).toBe(true);
  });

  it('refuses to change a completed worksite’s shares, before any write', async () => {
    tx.$queryRaw.mockImplementation(rawAnswers('completed'));

    await expect(repository.replaceShares('org-1', 't-1', [{ contractItemId: 'ci-1', plannedQuantity: 1 }])).rejects.toEqual(
      new ScheduleClosedException('items'),
    );
    expect(tx.taskContractItem.deleteMany).not.toHaveBeenCalled();
    expect(tx.taskContractItem.upsert).not.toHaveBeenCalled();
  });

  it('refuses a list whose item was deleted since it was checked — a 409, not a failed write', async () => {
    tx.$queryRaw.mockImplementation(async (sql: TemplateStringsArray, ...args: unknown[]) =>
      sql.join('?').includes('"contract_items"') ? [] : rawAnswers()(sql, ...args),
    );

    await expect(
      repository.replaceShares('org-1', 't-1', [{ contractItemId: 'ci-1', plannedQuantity: 1 }]),
    ).rejects.toBeInstanceOf(ContractItemRemovedException);
    expect(tx.taskContractItem.upsert).not.toHaveBeenCalled();
  });

  it('records nothing on a share taken off its task meanwhile — a 409, not a failed write', async () => {
    tx.taskContractItem.count.mockResolvedValueOnce(0);
    const share = { id: 's-1', taskId: 't-1', contractItemId: 'ci-1', worksiteId: 'ws-1', worksiteCompleted: false, worksiteStartsOn: null };
    const entry = { doneOn: '2026-12-01', quantity: 5, pkStartM: null, pkEndM: null, note: null };

    await expect(repository.recordQuantity('org-1', share, entry, 'u-1')).rejects.toBeInstanceOf(ShareRemovedException);
    expect(tx.quantityEntry.create).not.toHaveBeenCalled();
  });

  it('counts only current items’ numbers as taken: a deleted one’s is free again', async () => {
    prisma.contractItem.findMany.mockResolvedValueOnce([{ number: '3.2.1' }]);

    await repository.itemNumbers('ws-1');

    expect(prisma.contractItem.findMany).toHaveBeenCalledWith({ where: { worksiteId: 'ws-1', deletedAt: null, origin: { not: 'task' } }, select: { number: true } });
  });

  it('knows a lowest line by its having no line under it', async () => {
    prisma.worksiteTask.findFirst
      .mockResolvedValueOnce({ worksiteId: 'ws-1', _count: { children: 0 } })
      .mockResolvedValueOnce({ worksiteId: 'ws-1', _count: { children: 2 } })
      .mockResolvedValueOnce(null);
    await expect(repository.findTask('t')).resolves.toEqual({ worksiteId: 'ws-1', isLeaf: true });
    await expect(repository.findTask('p')).resolves.toEqual({ worksiteId: 'ws-1', isLeaf: false });
    await expect(repository.findTask('x')).resolves.toBeNull();
  });

  it('answers 404 to a list for a line deleted while it waited for the line’s lock — never a failed write', async () => {
    tx.worksiteTask.count.mockResolvedValueOnce(0);
    await expect(repository.replaceShares('org-1', 't-1', [{ contractItemId: 'ci-1', plannedQuantity: 600 }])).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(tx.worksiteTask.count).toHaveBeenCalledWith({ where: { id: 't-1', worksite: { deletedAt: null } } });
    expect(tx.taskContractItem.upsert).not.toHaveBeenCalled();
  });

  it('refuses items for a task marked done, read under its lock — an empty list still goes', async () => {
    tx.taskCompletion.findFirst.mockResolvedValueOnce({ kind: 'done' });
    await expect(repository.replaceShares('org-1', 't-1', [{ contractItemId: 'ci-1', plannedQuantity: 600 }])).rejects.toMatchObject({
      kind: 'conflict',
      fieldErrors: [{ field: 'items', code: PLAN_EDIT_ERRORS.taskDone }],
    });
    expect(tx.taskContractItem.upsert).not.toHaveBeenCalled();
    tx.taskCompletion.findFirst.mockClear();
    prisma.taskContractItem.findMany.mockResolvedValueOnce([]);
    await repository.replaceShares('org-1', 't-1', []);
    // Nothing to measure it with: the box is not even read.
    expect(tx.taskCompletion.findFirst).not.toHaveBeenCalled();
    expect(tx.taskContractItem.deleteMany).toHaveBeenCalled();
  });

  it('replaces a task’s shares in one transaction: drops the others, writes each', async () => {
    prisma.taskContractItem.findMany.mockResolvedValueOnce([]);
    await repository.replaceShares('org-1', 't-1', [
      { contractItemId: 'ci-1', plannedQuantity: 600 },
      { contractItemId: 'ci-2', plannedQuantity: 300, plannedPkStartM: 0, plannedPkEndM: 2400, dailyRate: 250 },
    ]);

    expect(tx.taskContractItem.deleteMany).toHaveBeenCalledWith({
      where: { taskId: 't-1', contractItemId: { notIn: ['ci-1', 'ci-2'] } },
    });
    // A stretch or a rate left out is none: the whole list is given each time.
    const none = { plannedPkStartM: null, plannedPkEndM: null, dailyRate: null };
    expect(tx.taskContractItem.upsert).toHaveBeenCalledWith({
      where: { taskId_contractItemId: { taskId: 't-1', contractItemId: 'ci-1' } },
      create: { organizationId: 'org-1', taskId: 't-1', contractItemId: 'ci-1', plannedQuantity: 600, ...none },
      update: { plannedQuantity: 600, ...none },
    });
    expect(tx.taskContractItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { plannedQuantity: 300, plannedPkStartM: 0, plannedPkEndM: 2400, dailyRate: 250 } }),
    );
  });

  it('reads a share with its item’s words and value', async () => {
    prisma.taskContractItem.findMany.mockResolvedValueOnce([
      {
        id: 's-1',
        taskId: 't-1',
        contractItemId: 'ci-1',
        plannedQuantity: decimal(0.5),
        dailyRate: decimal(250.5),
        contractItem: {
          number: '3.2.1',
          label: 'Grave',
          unit: 'm3',
          unitPrice: 1001n,
          section: { id: 'sec-a', number: 'A', label: 'Chaussées', position: 1 },
        },
      },
      {
        id: 's-2',
        taskId: 't-1',
        contractItemId: 'ci-2',
        plannedQuantity: decimal(1),
        dailyRate: null,
        contractItem: { number: '3.2.2', label: 'Imprégnation', unit: 'm2', unitPrice: 1n, section: null },
      },
    ]);
    const [share, unrated] = await repository.taskShares('t-1');
    expect(share).toMatchObject({ number: '3.2.1', plannedQuantity: 0.5, dailyRate: 250.5, unitPrice: 1001, plannedValue: 501 });
    expect(unrated?.dailyRate).toBeNull();
    expect(share?.section).toEqual({ id: 'sec-a', number: 'A', label: 'Chaussées', position: 1 });
    expect(unrated?.section).toBeNull();
    // The chapter through the item, in the schedule's order, the share's id last.
    expect(prisma.taskContractItem.findMany.mock.lastCall?.[0]).toMatchObject({
      include: { contractItem: { select: { section: { select: { id: true, number: true, label: true, position: true } } } } },
      orderBy: [{ contractItem: { position: 'asc' } }, { id: 'asc' }],
    });
  });

  it('imports the lines after the last item, and turns a number taken meanwhile into that line’s problem', async () => {
    const lines = [
      { row: 2, number: '1', label: 'Grave', unit: 'm3', contractQuantity: 10, unitPrice: 42000, sectionKey: null },
      { row: 3, number: '2', label: 'Enrobé', unit: 't', contractQuantity: 5, sectionKey: null },
    ];
    tx.contractItem.aggregate.mockResolvedValue({ _max: { position: 4 } });
    tx.contractItem.create.mockReset().mockResolvedValue({});

    await expect(repository.createItems('org-1', 'ws-1', lines, [])).resolves.toEqual({ created: 2, sections: 0 });
    expect(tx.contractItem.create.mock.calls.map(([args]) => args.data)).toEqual([
      expect.objectContaining({ number: '1', unitPrice: 42000n, position: 5, organizationId: 'org-1', worksiteId: 'ws-1' }),
      expect.objectContaining({ number: '2', unitPrice: 0n, position: 6 }),
    ]);

    tx.contractItem.create.mockReset().mockResolvedValueOnce({}).mockRejectedValueOnce(clash(['worksite_id', 'number']));
    const refused = repository.createItems('org-1', 'ws-1', lines, []);
    await expect(refused).rejects.toBeInstanceOf(ContractImportRejectedException);
    await expect(refused).rejects.toMatchObject({
      fieldErrors: [expect.objectContaining({ field: '3.number', code: 'contractImport.errors.numberTaken' })],
    });
  });

  it('corrects under the entry’s lock, keeps what it said, and recomputes the task in the same transaction', async () => {
    const before = {
      id: 'e-1',
      worksiteId: 'ws-1',
      taskContractItemId: 's-1',
      doneOn: new Date('2026-12-02T00:00:00Z'),
      quantity: decimal(230),
      pkStartM: 1200,
      pkEndM: 1650,
      note: null,
      enteredById: 'u-1',
      createdAt: new Date('2026-12-02T09:00:00Z'),
    };
    tx.quantityEntry.findFirstOrThrow.mockResolvedValueOnce(before);
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ status: 'in_progress' }]);
    tx.quantityEntry.update.mockResolvedValueOnce({
      ...before,
      quantity: decimal(0),
      share: { taskId: 't-1', contractItemId: 'ci-1' },
      _count: { corrections: 1 },
    });
    tx.taskContractItem.findMany.mockResolvedValueOnce([
      { id: 's-1', plannedQuantity: decimal(1000), contractItem: { unitPrice: 0n } },
    ]);
    tx.quantityEntry.groupBy.mockResolvedValueOnce([]);

    const entry = await repository.correctQuantity(
      'org-1',
      { id: 'e-1', taskId: 't-1', worksiteCompleted: false, worksiteStartsOn: null },
      { doneOn: '2026-12-02', quantity: 0, pkStartM: 1200, pkEndM: 1650, reason: 'Doublon' },
      { id: 'u-2', label: 'chef@ex.tn' },
    );

    // The entry's row, then the task's: both locked with the company named.
    const locks = tx.$queryRaw.mock.calls.map((call) => [(call[0] as string[]).join('?'), ...call.slice(1)]);
    expect(locks[0]?.[0]).toContain('"quantity_entries"');
    expect(locks[0]?.slice(1)).toEqual(['e-1', 'org-1']);
    expect(locks[1]?.[0]).toContain('"worksites"');
    expect(locks[1]?.[0]).toContain('FOR SHARE');
    expect(locks[2]?.[0]).toContain('"worksite_tasks"');
    expect(lockedRows()[3]).toBe('contract_items:ci-1:share');
    expect(tx.quantityCorrection.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organizationId: 'org-1',
        quantityEntryId: 'e-1',
        correctedById: 'u-2',
        correctedByLabel: 'chef@ex.tn',
        previousQuantity: before.quantity,
        previousPkStartM: 1200,
        quantity: 0,
        reason: 'Doublon',
      }),
    });
    expect(entry).toMatchObject({ quantity: 0, corrections: 1 });
  });

  it('refuses a correction once the worksite is closed, read under its lock', async () => {
    tx.quantityEntry.findFirstOrThrow.mockResolvedValueOnce({ id: 'e-1', worksiteId: 'ws-1' });
    tx.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ status: 'completed' }]);
    tx.quantityCorrection.create.mockClear();

    await expect(
      repository.correctQuantity(
        'org-1',
        { id: 'e-1', taskId: 't-1', worksiteCompleted: false, worksiteStartsOn: null },
        { doneOn: '2026-12-02', quantity: 0, pkStartM: null, pkEndM: null, reason: 'Doublon' },
        { id: 'u-2', label: 'chef@ex.tn' },
      ),
    ).rejects.toBeInstanceOf(WorksiteCompletedException);
    expect(tx.quantityCorrection.create).not.toHaveBeenCalled();
  });
});
