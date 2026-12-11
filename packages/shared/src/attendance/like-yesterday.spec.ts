import { describe, expect, it } from 'vitest';
import { daysBefore, likeYesterday, LOOK_BACK_DAYS, worked, type LikeYesterdayDay } from './like-yesterday';

const [W1, W2, W3, W4, T1, T2] = ['w1', 'w2', 'w3', 'w4', 't1', 't2'];
type Entry = LikeYesterdayDay['entries'][number];
const entry = (workerId: string, over: Partial<Entry> = {}): Entry => ({
  workerId,
  present: null,
  taskId: null,
  tasks: [{ id: T1 }, { id: T2 }],
  ...over,
});
const MONDAY = '2026-12-07';
/** Saturday: W1 on the earthworks, W2 absent, W3 present — since taken off the worksite — W4 present. */
const SATURDAY: LikeYesterdayDay = {
  date: '2026-12-05',
  entries: [entry(W1, { present: true, taskId: T1 }), entry(W2, { present: false }), entry(W3, { present: true, taskId: T2 }), entry(W4, { present: true, taskId: T2 })],
};

describe('« comme hier », the source day', () => {
  it('looks back seven days, nearest first', () => {
    expect(LOOK_BACK_DAYS).toBe(7);
    expect(daysBefore(MONDAY)).toEqual(['2026-12-06', '2026-12-05', '2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01', '2026-11-30']);
    expect(daysBefore('2027-01-01', 2)).toEqual(['2026-12-31', '2026-12-30']);
  });

  it('starts from a day someone was present on — a Sunday, a day of absents, an unread day skipped', () => {
    expect(worked(SATURDAY)).toBe(true);
    expect(worked({ date: '2026-12-06', entries: [entry(W1), entry(W2, { present: false })] })).toBe(false);
    expect(worked(null)).toBe(false);
  });

  it('keeps the type it is given', () => {
    const kept: LikeYesterdayDay & { keptAt: string } = { ...SATURDAY, keptAt: 'now' };
    const days = [null, kept];
    // The type guard narrows to the caller's own type: `keptAt` is still there.
    expect(days.filter(worked).map((day) => day.keptAt)).toEqual(['now']);
  });
});

describe('« comme hier », what it fills in', () => {
  const today: LikeYesterdayDay = {
    date: MONDAY,
    entries: [entry(W1, { tasks: [{ id: T2 }] }), entry(W2), entry(W4, { present: false })],
  };

  it('fills in only the present of that day, still expected, not yet tapped', () => {
    // W2 was absent; W3 is no longer expected; W4 already tapped today.
    expect(likeYesterday(SATURDAY, today, new Set())).toEqual([{ workerId: W1 }]);
  });

  it('never fills a worker waiting in the queue', () => {
    expect(likeYesterday(SATURDAY, today, new Set([W1]))).toEqual([]);
  });

  it('keeps the task only when it is still one of the worker’s today — left to the API otherwise', () => {
    const still: LikeYesterdayDay = { date: MONDAY, entries: [entry(W1)] };
    expect(likeYesterday(SATURDAY, still, new Set())).toEqual([{ workerId: W1, taskId: T1 }]);
    expect(likeYesterday(SATURDAY, today, new Set())).toEqual([{ workerId: W1 }]);
  });

  it('today unknown: whoever is not queued, without a task', () => {
    expect(likeYesterday(SATURDAY, null, new Set([W4]))).toEqual([{ workerId: W1 }, { workerId: W3 }]);
  });
});
