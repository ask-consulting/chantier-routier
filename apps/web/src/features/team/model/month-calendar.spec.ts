import { describe, expect, it } from 'vitest';
import type { IWorkerAttendanceDay } from '@chantia/shared';
import { monthSummary, monthWeeks, weekdayIndex } from './month-calendar';

const kept = (date: string, present: boolean, validated = false): IWorkerAttendanceDay => ({ date, present, task: null, validated });

describe('a worker’s month as a calendar', () => {
  it('runs Monday to Sunday, the official week, with the days of other months left blank', () => {
    // December 2026 starts on a Tuesday and ends on a Thursday.
    expect(weekdayIndex('2026-12-01')).toBe(1);
    const weeks = monthWeeks('2026-12', [], '2026-12-31');
    expect(weeks).toHaveLength(5);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0]![0]).toBeNull();
    expect(weeks[0]![1]?.date).toBe('2026-12-01');
    expect(weeks[4]![3]?.date).toBe('2026-12-31');
    expect(weeks[4]![4]).toBeNull();
  });

  it('says each day: kept present or absent, Sunday at rest, a working day gone by with nothing kept, and what is to come', () => {
    const weeks = monthWeeks('2026-12', [kept('2026-12-01', true, true), kept('2026-12-02', false), kept('2026-12-06', true)], '2026-12-07');
    const status = (date: string) => weeks.flat().find((cell) => cell?.date === date)?.status;
    expect(status('2026-12-01')).toBe('present');
    expect(status('2026-12-02')).toBe('absent');
    expect(status('2026-12-03')).toBe('unrecorded');
    // A Sunday with somebody there says so; one without is the rest.
    expect(status('2026-12-06')).toBe('present');
    expect(status('2026-12-13')).toBe('upcoming');
    expect(status('2026-12-07')).toBe('unrecorded');
    expect(status('2026-12-08')).toBe('upcoming');
    expect(monthWeeks('2026-11', [], '2026-12-07').flat().find((cell) => cell?.date === '2026-11-29')?.status).toBe('nonWorking');
  });

  it('sums the month up', () => {
    const weeks = monthWeeks('2026-12', [kept('2026-12-01', true, true), kept('2026-12-02', false), kept('2026-12-03', true)], '2026-12-05');
    expect(monthSummary(weeks)).toEqual({ present: 2, absent: 1, unrecorded: 2, recorded: 3, validated: 1 });
  });
});
