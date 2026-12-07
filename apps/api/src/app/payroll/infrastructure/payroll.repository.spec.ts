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
    { workerId: 'w', worksiteId: 's', taskId: 't', date: new Date('2026-11-04T00:00:00Z'), hoursWorked: new Prisma.Decimal('8'), payMode: null, rate: null, validatedAt: null, worker: { name: 'Zied' }, worksite: { name: 'RN7' }, task: { label: 'Bordures' } },
  ]);
  const aggregate = vi.fn(async () => ({ _sum: { amount: null } }));
  const repository = new PayrollRepository({ timesheet: { findMany }, expense: { aggregate } } as unknown as TenantPrismaClient);

  it('reads the days present of the period as plain values, one worker’s when named', async () => {
    expect(await repository.presentDays('2026-11-01', '2026-11-30', 'w')).toEqual([
      { workerId: 'w', workerName: 'Zied', worksiteId: 's', worksiteName: 'RN7', taskId: null, taskLabel: null, date: '2026-11-03', present: true, hours: 7.5, payMode: 'hour', rate: 5_000, validated: true },
      { workerId: 'w', workerName: 'Zied', worksiteId: 's', worksiteName: 'RN7', taskId: 't', taskLabel: 'Bordures', date: '2026-11-04', present: true, hours: 8, payMode: null, rate: null, validated: false },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { present: true, date: { gte: new Date('2026-11-01T00:00:00Z'), lte: new Date('2026-11-30T00:00:00Z') }, workerId: 'w' } }),
    );
  });

  it('sums the advances not cancelled, 0 when there is none', async () => {
    expect(await repository.unassignedAdvances('2026-11-01', '2026-11-30')).toBe(0);
    expect(aggregate).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ type: 'advance', cancelledAt: null }) }));
  });
});
