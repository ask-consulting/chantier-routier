import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@chantia/shared';
import { CompletionRepository } from '../../src/app/progress/infrastructure/completion.repository';
import { harness } from './harness';

/**
 * Marking a task done reads, under the task's lock, what decides — never a
 * reading taken before the wait: a task measured while the mark waited is
 * refused as measured (docs/27).
 */
describe('a task marked done while it is being measured', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());
  const completions = new CompletionRepository(h.prisma);

  /** Sessions of this database waiting on a row lock right now. */
  async function lockWaits(): Promise<number> {
    const [row] = await h.base.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS "n" FROM pg_stat_activity WHERE "datname" = current_database() AND "wait_event_type" = 'Lock'`;
    return row?.n ?? 0;
  }

  it('refuses the mark as measured when the task was given a quantity while the mark waited for its lock', async () => {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const worksite = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const task = await h.base.worksiteTask.create({ data: { organizationId, worksiteId: worksite.id, level: 'task', label: 'Clôture', sortOrder: 1 } });
    const item = await h.base.contractItem.create({
      data: { organizationId, worksiteId: worksite.id, number: `task:${task.id}`, label: 'Clôture', unit: 'ml', unitPrice: 0n, contractQuantity: 120, origin: 'task', position: 0 },
    });

    // A quantity given to the task, as `POST …/measure` does: the task locked, then its share written.
    let release!: () => void;
    let holding = false;
    const measuring = h.base.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "public"."worksite_tasks" WHERE "id" = ${task.id}::uuid FOR UPDATE`;
        await tx.taskContractItem.create({ data: { organizationId, taskId: task.id, contractItemId: item.id, plannedQuantity: 120 } });
        holding = true;
        await new Promise<void>((resolve) => (release = resolve));
      },
      { timeout: 20_000 },
    );
    await vi.waitFor(() => expect(holding).toBe(true));

    const marking = h.as(organizationId, () =>
      completions.markDone({ id: task.id, organizationId }, { id: accounts[0]!.id, label: 'Amel B.' }, null, { clientId: randomUUID(), digest: 'd' }),
    );
    // The mark waits for the task's lock: only then is the quantity committed.
    await vi.waitFor(async () => expect(await lockWaits()).toBeGreaterThanOrEqual(1));
    release();
    await measuring;

    expect(await marking).toBe('measured');
    expect(await h.base.taskCompletion.count({ where: { taskId: task.id } })).toBe(0);
  });
});
