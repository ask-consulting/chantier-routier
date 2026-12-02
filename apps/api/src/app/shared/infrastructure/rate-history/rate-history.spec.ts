import { describe, expect, it } from 'vitest';
import { PayMode, RateChangeScope } from '@chantia/shared';
import { asDate, rateChangeData, toDatedRates, toRateChange } from './rate-history';

describe('the rate history helpers', () => {
  it('writes a line with its day at midnight UTC, and nulls for what is not given', () => {
    expect(
      rateChangeData({
        organizationId: 'org',
        workerId: 'w',
        scope: RateChangeScope.WORKER,
        payMode: PayMode.HOUR,
        previousRate: null,
        rate: 16_000,
        effectiveFrom: '2026-12-02',
      }),
    ).toEqual({
      organizationId: 'org',
      workerId: 'w',
      scope: RateChangeScope.WORKER,
      worksiteId: null,
      taskId: null,
      assignmentId: null,
      payMode: PayMode.HOUR,
      previousRate: null,
      rate: 16_000,
      effectiveFrom: asDate('2026-12-02'),
      reason: null,
      changedById: null,
    });
  });

  it('reads lines as dated rates', () => {
    expect(
      toDatedRates([{ payMode: 'day', rate: 128_000n, effectiveFrom: asDate('2026-11-01') }]),
    ).toEqual([{ payMode: PayMode.DAY, rate: 128_000, effectiveFrom: '2026-11-01' }]);
  });

  it('shows a line on the worker’s file with where it applies', () => {
    const line = toRateChange({
      id: 'r',
      workerId: 'w',
      scope: 'worksite',
      worksiteId: 'ws',
      taskId: null,
      payMode: 'day',
      previousRate: 128_000n,
      rate: 140_000n,
      effectiveFrom: asDate('2026-12-16'),
      reason: 'Ancienneté',
      changedById: 'u',
      createdAt: new Date('2026-12-02T10:00:00.000Z'),
      worksite: { name: 'Route RR 117' },
      task: null,
    });
    expect(line).toMatchObject({
      scope: RateChangeScope.WORKSITE,
      worksiteName: 'Route RR 117',
      taskLabel: null,
      previousRate: 128_000,
      rate: 140_000,
      effectiveFrom: '2026-12-16',
      createdAt: '2026-12-02T10:00:00.000Z',
    });
  });
});
