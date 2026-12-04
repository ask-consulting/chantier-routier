import { describe, expect, it } from 'vitest';
import { lineReceipt, orderReceipt } from './delivery-rules';

describe('lineReceipt', () => {
  it('is pending until something arrives', () => {
    expect(lineReceipt(30, [])).toEqual({ ordered: 30, delivered: 0, remaining: 30, status: 'pending' });
  });

  it('adds up the deliveries without floating-point dust', () => {
    // 0.1 + 0.2 is 0.30000000000000004 in binary.
    expect(lineReceipt(0.3, [0.1, 0.2])).toMatchObject({ delivered: 0.3, remaining: 0, status: 'complete' });
  });

  it('says what is still to come on a partial delivery', () => {
    expect(lineReceipt(30, [12.5, 10])).toMatchObject({ delivered: 22.5, remaining: 7.5, status: 'partial' });
  });

  it('flags more than ordered, and owes nothing more', () => {
    expect(lineReceipt(30, [31.2])).toMatchObject({ delivered: 31.2, remaining: 0, status: 'over' });
  });
});

describe('orderReceipt', () => {
  const at = (status: 'pending' | 'partial' | 'complete' | 'over') => ({ ordered: 1, delivered: 0, remaining: 0, status });

  it('reads the whole order from its lines', () => {
    expect(orderReceipt([at('pending'), at('pending')])).toBe('pending');
    expect(orderReceipt([at('complete'), at('pending')])).toBe('partial');
    expect(orderReceipt([at('complete'), at('complete')])).toBe('complete');
    expect(orderReceipt([at('complete'), at('over')])).toBe('over');
  });
});
