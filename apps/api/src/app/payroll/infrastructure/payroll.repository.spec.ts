import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { PayrollRepository } from './payroll.repository';

describe('the sources of the pay', () => {
  const findMany = vi.fn(async () => [
    {
      workerId: 'w',
      worksiteId: 's',
      taskId: null,
      date: new Date('2026-11-03T00:00:00Z'),
      hoursWorked: new Prisma.Decimal('7.5'),
      payMode: 'hour',
      rate: 5_000n,
      validatedAt: new Date(),
      worker: { name: 'Zied' },
      worksite: { name: 'RN7' },
      task: null,
    },
    { workerId: 'w', worksiteId: 's', taskId: 't', date: new Date('2026-11-04T00:00:00Z'), hoursWorked: new Prisma.Decimal('8'), payMode: null, rate: null, validatedAt: null, worker: { name: 'Zied' }, worksite: { name: 'RN7' }, task: { label: 'Bordures', completedAt: new Date() } },
  ]);
  const aggregate = vi.fn(async () => ({ _sum: { amount: null } }));
  const tasks = vi.fn(async () => [
    {
      id: 't1',
      label: 'Bordures',
      // 30 November at 23:30 UTC: already 1 December in Tunis — out of November.
      completedAt: new Date('2026-11-30T23:30:00Z'),
      worksite: { name: 'RN7' },
      workers: [],
      timesheets: [],
      paidLumpSums: [],
    },
    {
      id: 't2',
      label: 'Caniveaux',
      // 31 October at 23:30 UTC: 1 November in Tunis — in it.
      completedAt: new Date('2026-10-31T23:30:00Z'),
      worksite: { name: 'RN7' },
      workers: [{ workerId: 'zied', rate: 300_000n, worker: { name: 'Zied' } }],
      timesheets: [
        { workerId: 'zied', rate: 1n, worker: { name: 'Zied' } },
        { workerId: 'amel', rate: null, worker: { name: 'Amel' } },
        { workerId: 'amel', rate: 250_000n, worker: { name: 'Amel' } },
        { workerId: 'nour', rate: null, worker: { name: 'Nour' } },
        // Paid in a closed month already: never again.
        { workerId: 'hedi', rate: 200_000n, worker: { name: 'Hédi' } },
      ],
      paidLumpSums: [{ workerId: 'hedi' }],
    },
  ]);
  const repository = new PayrollRepository({ timesheet: { findMany }, expense: { aggregate }, worksiteTask: { findMany: tasks } } as unknown as TenantPrismaClient);

  it('reads the days present of the period as plain values, one worker’s when named', async () => {
    expect(await repository.presentDays('2026-11-01', '2026-11-30', 'w')).toEqual([
      { workerId: 'w', workerName: 'Zied', worksiteId: 's', worksiteName: 'RN7', taskId: null, taskLabel: null, taskCompleted: false, date: '2026-11-03', present: true, hours: 7.5, payMode: 'hour', rate: 5_000, validated: true },
      { workerId: 'w', workerName: 'Zied', worksiteId: 's', worksiteName: 'RN7', taskId: 't', taskLabel: 'Bordures', taskCompleted: true, date: '2026-11-04', present: true, hours: 8, payMode: null, rate: null, validated: false },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { present: true, date: { gte: new Date('2026-11-01T00:00:00Z'), lte: new Date('2026-11-30T00:00:00Z') }, workerId: 'w' } }),
    );
  });

  it('sums the advances not cancelled, 0 when there is none', async () => {
    expect(await repository.unassignedAdvances('2026-11-01', '2026-11-30')).toBe(0);
    expect(aggregate).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ type: 'advance', workerId: null, cancelledAt: null }) }));
  });

  it('gives each worker’s lump sum on the lowest tasks done in the month, on the site’s clock', async () => {
    expect(await repository.lumpSumsDue('2026-11-01', '2026-11-30')).toEqual([
      // Assigned: their assignment's rate, whatever the days froze.
      { workerId: 'zied', workerName: 'Zied', taskId: 't2', taskLabel: 'Caniveaux', worksiteName: 'RN7', completedOn: '2026-11-01', amount: 300_000 },
      // Taken off since: the last rate frozen on their days.
      { workerId: 'amel', workerName: 'Amel', taskId: 't2', taskLabel: 'Caniveaux', worksiteName: 'RN7', completedOn: '2026-11-01', amount: 250_000 },
      // Nothing says it: null, never invented.
      { workerId: 'nour', workerName: 'Nour', taskId: 't2', taskLabel: 'Caniveaux', worksiteName: 'RN7', completedOn: '2026-11-01', amount: null },
    ]);
    expect(tasks).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ children: { none: {} } }) }));
  });
});
