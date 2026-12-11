import { describe, expect, it } from 'vitest';
import { PayMode } from '../enums/plan.enums';
import { defaultTaskRate, isWorksitePayMode, HOURS_PER_DAY } from './pay';

describe('defaultTaskRate', () => {
  it('proposes the worker’s rate by the hour, a working day of it by the day', () => {
    expect(defaultTaskRate(PayMode.HOUR, 6500)).toBe(6500);
    expect(defaultTaskRate(PayMode.DAY, 6500)).toBe(6500 * HOURS_PER_DAY);
  });

  it('proposes nothing for a lump sum, agreed per task, nor by the month, the file\'s salary', () => {
    expect(defaultTaskRate(PayMode.TASK, 6500)).toBeNull();
    expect(defaultTaskRate(PayMode.MONTH, 6500)).toBeNull();
  });
});

describe('isWorksitePayMode', () => {
  it('pays a worker attached to the worksite by the day or the hour, never by the task', () => {
    expect(isWorksitePayMode(PayMode.DAY)).toBe(true);
    expect(isWorksitePayMode(PayMode.HOUR)).toBe(true);
    expect(isWorksitePayMode(PayMode.MONTH)).toBe(true);
    expect(isWorksitePayMode(PayMode.TASK)).toBe(false);
  });
});
