import { afterAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { TaskTeamRepository } from '../../src/app/planning/infrastructure/repositories/task-team.repository';
import { filePayInForce } from '../../src/app/shared/infrastructure/rate-history/rate-history';
import { harness } from './harness';

/**
 * A rate out of the pay's bounds — an old `hourly_rate`, never bounded, and
 * the history line copied from it (docs/21): read as no pay by every module,
 * never copied into an assignment.
 */
describe('a rate out of bounds, read', () => {
  const h = harness();

  afterAll(async () => {
    await h.base.$disconnect();
  });

  async function aWorker(hourlyRate: bigint, lines: { rate: bigint; effectiveFrom: string }[]) {
    const { organizationId } = await h.company([{ role: UserRole.ADMIN }]);
    const worker = await h.base.worker.create({ data: { organizationId, name: 'Karim', hourlyRate } });
    for (const line of lines) {
      await h.base.workerRateChange.create({
        data: { organizationId, workerId: worker.id, scope: 'worker', payMode: 'hour', rate: line.rate, effectiveFrom: new Date(`${line.effectiveFrom}T00:00:00Z`) },
      });
    }
    return worker;
  }

  it('gives no pay from a last line out of bounds — never the older line in its place', async () => {
    const above = await aWorker(2_000_000_000n, [
      { rate: 18_500n, effectiveFrom: '2026-01-01' },
      { rate: 2_000_000_000n, effectiveFrom: '2026-06-01' },
    ]);
    const fine = await aWorker(18_500n, [{ rate: 18_500n, effectiveFrom: '2026-01-01' }]);

    const inForce = await filePayInForce(h.base, [above.id, fine.id], '2026-12-11');
    expect(inForce.has(above.id)).toBe(false);
    expect(inForce.get(fine.id)).toEqual({ payBasis: 'hour', rate: 18_500 });
    // Before the line out of bounds, the one then in force.
    expect((await filePayInForce(h.base, [above.id], '2026-05-31')).get(above.id)).toEqual({ payBasis: 'hour', rate: 18_500 });
  });

  it('assigns no rate of a file out of bounds — the columns, the history, the old hourly rate alike', async () => {
    const above = await aWorker(2_000_000_000n, [{ rate: 2_000_000_000n, effectiveFrom: '2026-01-01' }]);
    const zero = await aWorker(0n, []);
    const fine = await aWorker(18_500n, [{ rate: 18_500n, effectiveFrom: '2026-01-01' }]);
    const team = new TaskTeamRepository(h.base as never);

    expect(await team.findActiveWorker(above.id)).toEqual({ hourlyRate: null, payBasis: null, rate: null });
    expect(await team.findActiveWorker(zero.id)).toEqual({ hourlyRate: null, payBasis: null, rate: null });
    expect(await team.findActiveWorker(fine.id)).toEqual({ hourlyRate: 18_500, payBasis: 'hour', rate: 18_500 });
  });
});
