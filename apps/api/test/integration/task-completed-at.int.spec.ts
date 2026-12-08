import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { ControlResult, UserRole } from '@chantia/shared';
import { ContractRepository } from '../../src/app/contract/infrastructure/contract.repository';
import { ControlCheckRepository } from '../../src/app/control-checks/infrastructure/control-check.repository';
import { CompletionRepository } from '../../src/app/progress/infrastructure/completion.repository';
import { harness } from './harness';

/**
 * The day a task was done — the day its lump sum falls due (docs/21) — kept
 * by the trigger `tg_worksite_tasks_completed_at`, whatever writes the
 * progress: the box (or a percentage entered), the quantities, a control.
 */
describe('the day a task was done, on a real database', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  async function aTask(extra: { isControl?: boolean } = {}) {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const task = await h.base.worksiteTask.create({ data: { organizationId, worksiteId: worksite.id, level: 'task', label: 'Bordures', sortOrder: 1, ...extra } });
    const completedAt = async () => (await h.base.worksiteTask.findUniqueOrThrow({ where: { id: task.id } })).completedAt;
    const as = <T>(work: () => Promise<T>) => h.as(organizationId, work);
    return { organizationId, accounts, worksite, task, completedAt, as };
  }

  it('dates a box marked once, keeps it at 100, clears it when reopened — and dates it again when marked again', async () => {
    const t = await aTask();
    const box = new CompletionRepository(h.prisma);
    const by = { id: t.accounts[0]!.id, label: 'Chef' };
    expect(await t.completedAt()).toBeNull();

    await t.as(() => box.enterPercentage(t.task.id, by, 100));
    const first = await t.completedAt();
    expect(first).toBeInstanceOf(Date);
    // Its own date, close to now: never a clock off by the server's zone.
    expect(Math.abs(first!.getTime() - Date.now())).toBeLessThan(60_000);

    await t.as(() => box.enterPercentage(t.task.id, by, 100));
    expect(await t.completedAt()).toEqual(first);

    const [done] = await t.as(() => box.list(t.task.id));
    await t.as(() => box.reopen({ id: t.task.id, organizationId: t.organizationId }, by, done!.id, 'Oubli'));
    expect(await t.completedAt()).toBeNull();

    await t.as(() => box.enterPercentage(t.task.id, by, 100));
    const again = await t.completedAt();
    expect(again).toBeInstanceOf(Date);
    expect(again!.getTime()).toBeGreaterThanOrEqual(first!.getTime());
  });

  it('refuses a date written by the code: the trigger holds the column', async () => {
    const t = await aTask();
    await h.base.worksiteTask.update({ where: { id: t.task.id }, data: { completedAt: new Date('2020-01-01T00:00:00Z') } });
    expect(await t.completedAt()).toBeNull();
  });

  it('dates the task the quantities bring to 100', async () => {
    const t = await aTask();
    const contract = new ContractRepository(h.prisma);
    const item = await h.base.contractItem.create({
      data: { organizationId: t.organizationId, worksiteId: t.worksite.id, number: '3.1', label: 'Bordures T2', unit: 'ml', unitPrice: 1_000n, contractQuantity: 100, position: 1 },
    });
    const share = await h.base.taskContractItem.create({ data: { organizationId: t.organizationId, taskId: t.task.id, contractItemId: item.id, plannedQuantity: 10 } });
    const ref = { id: share.id, taskId: t.task.id, contractItemId: item.id, worksiteId: t.worksite.id, worksiteCompleted: false, worksiteStartsOn: null };

    await t.as(() => contract.recordQuantity(t.organizationId, ref, { doneOn: '2026-12-01', quantity: 10, pkStartM: 0, pkEndM: 10, note: null }, t.accounts[0]!.id));

    const task = await h.base.worksiteTask.findUniqueOrThrow({ where: { id: t.task.id } });
    expect(task.progress).toBe(100);
    expect(task.completedAt).toBeInstanceOf(Date);
  });

  it('dates a control accepted, and clears the date when a later control refuses it', async () => {
    const t = await aTask({ isControl: true });
    const checks = new ControlCheckRepository(h.prisma);
    const check = (result: ControlResult) =>
      t.as(() =>
        checks.create({
          organizationId: t.organizationId,
          worksiteId: t.worksite.id,
          taskId: t.task.id,
          result,
          comment: null,
          photoFileIds: [],
          author: { id: t.accounts[0]!.id, label: 'Chef' },
          sentAt: new Date(),
          clientId: randomUUID(),
          requestDigest: randomUUID(),
        }),
      );

    await check(ControlResult.ACCEPTED);
    expect(await t.completedAt()).toBeInstanceOf(Date);
    await check(ControlResult.REFUSED);
    expect(await t.completedAt()).toBeNull();
  });
});
