import { describe, expect, it } from 'vitest';
import { PayBasis, PAYROLL_AMOUNT_MAX } from '@chantia/shared';
import { WorkerMapper } from './worker.mapper';

const row = (extra: Partial<{ payBasis: string | null; rate: bigint | null; hourlyRate: bigint | null }> = {}) =>
  ({ payBasis: null, rate: null, hourlyRate: null, ...extra }) as Parameters<typeof WorkerMapper.payOf>[0];

describe('WorkerMapper.payOf: the first pay a pay can hold', () => {
  it('takes the pay in force, then the columns, then the old hourly rate by the hour', () => {
    const inForce = { payBasis: PayBasis.MONTH, rate: 1_300_000 };
    expect(WorkerMapper.payOf(row({ payBasis: 'day', rate: 60_000n, hourlyRate: 7_000n }), inForce)).toEqual(inForce);
    expect(WorkerMapper.payOf(row({ payBasis: 'day', rate: 60_000n, hourlyRate: 7_000n }))).toEqual({ payBasis: PayBasis.DAY, rate: 60_000 });
    expect(WorkerMapper.payOf(row({ hourlyRate: 7_000n }))).toEqual({ payBasis: PayBasis.HOUR, rate: 7_000 });
    expect(WorkerMapper.payOf(row())).toBeNull();
  });

  it('reads an old hourly rate out of bounds as no pay', () => {
    expect(WorkerMapper.payOf(row({ hourlyRate: 2_000_000_000n }))).toBeNull();
    expect(WorkerMapper.payOf(row({ hourlyRate: 0n }))).toBeNull();
    expect(WorkerMapper.payOf(row({ hourlyRate: BigInt(PAYROLL_AMOUNT_MAX) }))).toEqual({ payBasis: PayBasis.HOUR, rate: PAYROLL_AMOUNT_MAX });
  });

  it('skips a history line out of bounds, copied from the old rate', () => {
    expect(WorkerMapper.payOf(row({ hourlyRate: 2_000_000_000n }), { payBasis: PayBasis.HOUR, rate: 2_000_000_000 })).toBeNull();
    expect(WorkerMapper.payOf(row({ payBasis: 'hour', rate: 18_500n }), { payBasis: PayBasis.HOUR, rate: 2_000_000_000 })).toEqual({ payBasis: PayBasis.HOUR, rate: 18_500 });
  });
});
