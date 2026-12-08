import { describe, expect, it } from 'vitest';
import {
  attendanceCount,
  canChangeDay,
  deduceTask,
  DEFAULT_WORK_HOURS,
  hasReason,
  hoursFor,
  isoDay,
  tasksForDay,
  type DatedTask,
} from './attendance';

const task = (id: string, plannedStart: string | null, plannedEnd: string | null): DatedTask => ({
  id,
  label: `Tâche ${id}`,
  plannedStart,
  plannedEnd,
});

describe('tasksForDay', () => {
  const assignments = [
    task('base', '2026-11-01', '2026-11-30'),
    task('bordures', '2026-12-01', '2026-12-10'),
    task('undated', null, null),
  ];

  it('keeps the tasks whose planned period covers the day, undated ones included', () => {
    expect(tasksForDay(assignments, '2026-12-02').map((t) => t.id)).toEqual(['bordures', 'undated']);
    expect(tasksForDay(assignments, '2026-11-30').map((t) => t.id)).toEqual(['base', 'undated']);
  });

  it('counts both ends of a period as inside it', () => {
    expect(tasksForDay([task('a', '2026-12-01', '2026-12-01')], '2026-12-01')).toHaveLength(1);
  });

  it('offers every assignment when none covers the day, rather than none', () => {
    const dated = [task('base', '2026-11-01', '2026-11-30'), task('bordures', '2026-12-01', '2026-12-10')];
    expect(tasksForDay(dated, '2027-01-15').map((t) => t.id)).toEqual(['base', 'bordures']);
  });

  it('returns only the id and the label', () => {
    expect(tasksForDay([task('a', null, null)], '2026-12-01')).toEqual([{ id: 'a', label: 'Tâche a' }]);
  });
});

describe('deduceTask', () => {
  it('picks the only candidate, and nothing when there are none or several', () => {
    expect(deduceTask([{ id: 'a', label: 'A' }])).toBe('a');
    expect(deduceTask([])).toBeNull();
    expect(deduceTask([{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }])).toBeNull();
  });
});

describe('hoursFor', () => {
  it('is a full day by default, what was entered otherwise, and nothing when absent', () => {
    expect(hoursFor(true, undefined)).toBe(DEFAULT_WORK_HOURS);
    expect(hoursFor(true, 4.5)).toBe(4.5);
    expect(hoursFor(false, 8)).toBe(0);
  });
});

describe('canChangeDay', () => {
  it('lets anyone change an open day, and only a corrector a validated one', () => {
    expect(canChangeDay(null, false)).toBe(true);
    expect(canChangeDay('2026-12-02T17:00:00.000Z', false)).toBe(false);
    expect(canChangeDay('2026-12-02T17:00:00.000Z', true)).toBe(true);
  });
});

describe('attendanceCount', () => {
  it('counts the present among everybody, the unrecorded counting as not present', () => {
    expect(attendanceCount([{ present: true }, { present: false }, { present: null }])).toEqual({
      present: 1,
      total: 3,
    });
  });
});

describe('isoDay', () => {
  it('reads the day in UTC', () => {
    expect(isoDay(new Date('2026-12-02T23:30:00.000Z'))).toBe('2026-12-02');
  });
});

describe('hasReason', () => {
  it('wants words, not blanks', () => {
    expect(hasReason('Oubli du matin')).toBe(true);
    expect(hasReason('   ')).toBe(false);
    expect(hasReason(undefined)).toBe(false);
    expect(hasReason(null)).toBe(false);
  });
});
