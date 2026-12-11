import { describe, expect, it } from 'vitest';
import { TASK_LINKS_MAX } from '../interfaces/worksite-plan.interface';
import { cyclePathParams, expectedSchedule, linkMakesCycle, scheduleAlerts, ScheduleAlertKind, type ScheduleLine } from './links';

const TODAY = '2027-03-10';
const line = (id: string, plannedStart: string | null, plannedEnd: string | null, over: Partial<ScheduleLine> = {}): ScheduleLine => ({
  id,
  plannedStart,
  plannedEnd,
  progress: 0,
  ...over,
});
const link = (predecessorId: string, successorId: string, lagDays = 0) => ({ predecessorId, successorId, lagDays });

describe('linkMakesCycle', () => {
  it('says nothing of a link that closes no loop — a diamond is not a loop', () => {
    // A → B → D and A → C → D: linking D → E loops nothing.
    const links = [link('A', 'B'), link('A', 'C'), link('B', 'D'), link('C', 'D')];
    expect(linkMakesCycle(links, { predecessorId: 'D', successorId: 'E' })).toBeNull();
    expect(linkMakesCycle(links, { predecessorId: 'B', successorId: 'C' })).toBeNull();
  });

  it('names the loop from the predecessor round to it: direct, and through three', () => {
    expect(linkMakesCycle([link('A', 'B')], { predecessorId: 'B', successorId: 'A' })).toEqual(['B', 'A', 'B']);
    const chain = [link('A', 'B'), link('B', 'C')];
    expect(linkMakesCycle(chain, { predecessorId: 'C', successorId: 'A' })).toEqual(['C', 'A', 'B', 'C']);
  });

  it('a line linked to itself is a loop', () => {
    expect(linkMakesCycle([], { predecessorId: 'A', successorId: 'A' })).toEqual(['A', 'A']);
  });

  it('walks each link a bounded number of times — 2 000 links, counted', () => {
    const links = Array.from({ length: TASK_LINKS_MAX }, (_, at) => link(`L${at}`, `L${at + 1}`));
    const work = { steps: 0 };
    const loop = linkMakesCycle(links, { predecessorId: `L${TASK_LINKS_MAX}`, successorId: 'L0' }, work);
    expect(loop).toHaveLength(TASK_LINKS_MAX + 2);
    // Indexed once, walked once — and the walk is counted.
    expect(work.steps).toBeGreaterThan(TASK_LINKS_MAX);
    expect(work.steps).toBeLessThanOrEqual(2 * TASK_LINKS_MAX);
  });
});

describe('cyclePathParams', () => {
  it('names twenty labels at most, then says it was cut', () => {
    expect(cyclePathParams(['a', 'b'], 20)).toEqual({ path: ['a', 'b'] });
    const long = Array.from({ length: 25 }, (_, at) => `l${at}`);
    expect(cyclePathParams(long, 20)).toEqual({ path: long.slice(0, 20), truncated: true });
  });
});

describe('expectedSchedule', () => {
  it('with no line, has no end', () => {
    const work = { steps: 0 };
    const schedule = expectedSchedule([], [], TODAY, work);
    expect(schedule.end).toBeNull();
    expect(schedule.lines.size).toBe(0);
    expect(work.steps).toBe(0);
  });

  it('a single line on time keeps its dates, critical, no slip', () => {
    const schedule = expectedSchedule([line('A', '2027-03-15', '2027-03-20')], [], TODAY);
    expect(schedule.lines.get('A')).toEqual({
      expectedStart: '2027-03-15',
      expectedEnd: '2027-03-20',
      slipDays: 0,
      totalFloat: 0,
      critical: true,
      pushedBy: null,
      state: 'notStarted',
    });
    expect(schedule.end).toBe('2027-03-20');
  });

  it('carries a delay along a chain of three, each length kept, and names who pushed', () => {
    // A was due 1–5 March, not started: it starts today at the earliest.
    const lines = [line('A', '2027-03-01', '2027-03-05'), line('B', '2027-03-06', '2027-03-08'), line('C', '2027-03-09', '2027-03-12')];
    const schedule = expectedSchedule(lines, [link('A', 'B'), link('B', 'C')], TODAY);
    expect(schedule.lines.get('A')).toMatchObject({ expectedStart: TODAY, expectedEnd: '2027-03-14', slipDays: 9, pushedBy: null });
    expect(schedule.lines.get('B')).toMatchObject({ expectedStart: '2027-03-15', expectedEnd: '2027-03-17', slipDays: 9, pushedBy: 'A' });
    expect(schedule.lines.get('C')).toMatchObject({ expectedStart: '2027-03-18', expectedEnd: '2027-03-21', slipDays: 9, pushedBy: 'B' });
    expect(schedule.end).toBe('2027-03-21');
  });

  it('a negative lag overlaps: the successor starts before its predecessor ends', () => {
    const lines = [line('A', '2027-03-15', '2027-03-20'), line('B', '2027-03-15', '2027-03-16')];
    const schedule = expectedSchedule(lines, [link('A', 'B', -2)], TODAY);
    // 20 + 1 − 2 = 19.
    expect(schedule.lines.get('B')).toMatchObject({ expectedStart: '2027-03-19', expectedEnd: '2027-03-20', pushedBy: 'A' });
  });

  it('with two predecessors, the later one commands', () => {
    const lines = [line('A', '2027-03-15', '2027-03-16'), line('B', '2027-03-15', '2027-03-25'), line('C', '2027-03-17', '2027-03-18')];
    const schedule = expectedSchedule(lines, [link('A', 'C'), link('B', 'C')], TODAY);
    expect(schedule.lines.get('C')).toMatchObject({ expectedStart: '2027-03-26', pushedBy: 'B' });
  });

  it('a finished line no longer moves, and pushes nothing past its actual end', () => {
    const lines = [line('A', '2027-03-01', '2027-03-05', { progress: 100, actualStart: '2027-03-02', actualEnd: '2027-03-04' }), line('B', '2027-03-15', '2027-03-18')];
    const schedule = expectedSchedule(lines, [link('A', 'B')], TODAY);
    expect(schedule.lines.get('A')).toMatchObject({ expectedStart: '2027-03-02', expectedEnd: '2027-03-04', state: 'finished', critical: false });
    expect(schedule.lines.get('B')).toMatchObject({ expectedStart: '2027-03-15', pushedBy: null });
  });

  it('a started line runs from its actual start at its pace, never ending before today', () => {
    // Started 1 March, 40 % on the 10th: 10 days for 40 % → 25 days → 25 March.
    const lines = [line('A', '2027-03-01', '2027-03-12', { progress: 40, actualStart: '2027-03-01' })];
    expect(expectedSchedule(lines, [], TODAY).lines.get('A')).toMatchObject({ expectedEnd: '2027-03-25', slipDays: 13, state: 'started' });
    const behind = [line('A', '2027-02-01', '2027-02-05', { actualStart: '2027-02-01' })];
    expect(expectedSchedule(behind, [], TODAY).lines.get('A')).toMatchObject({ expectedEnd: TODAY });
  });

  it('a line without dates stays out, and its links carry nothing — no date invented', () => {
    const lines = [line('A', null, null), line('B', '2027-03-15', '2027-03-18')];
    const schedule = expectedSchedule(lines, [link('A', 'B')], TODAY);
    expect(schedule.lines.has('A')).toBe(false);
    expect(schedule.lines.get('B')).toMatchObject({ expectedStart: '2027-03-15', pushedBy: null });
  });

  it('a link from a line without dates does not stop the dated ones from pushing', () => {
    const lines = [line('A', null, null), line('C', '2027-03-15', '2027-03-20'), line('B', '2027-03-15', '2027-03-18')];
    const schedule = expectedSchedule(lines, [link('A', 'B'), link('C', 'B')], TODAY);
    expect(schedule.lines.get('B')).toMatchObject({ expectedStart: '2027-03-21', pushedBy: 'C' });
  });

  it('a finished line drives nothing: never critical, even with no float', () => {
    const lines = [line('A', '2027-03-01', '2027-03-05', { progress: 100, actualEnd: '2027-03-05' })];
    expect(expectedSchedule(lines, [], TODAY).lines.get('A')).toMatchObject({ totalFloat: 0, critical: false });
  });

  it('counts the lag going backwards too', () => {
    // A (5 days) → C ; B (2 days) → C with 2 days between: B may slip 1 day only.
    const lines = [line('A', '2027-03-15', '2027-03-19'), line('B', '2027-03-15', '2027-03-16'), line('C', '2027-03-20', '2027-03-21')];
    const schedule = expectedSchedule(lines, [link('A', 'C'), link('B', 'C', 2)], TODAY);
    expect(schedule.lines.get('B')).toMatchObject({ totalFloat: 1, critical: false });
  });

  it('a successor already started waits for no one: its predecessor keeps its float', () => {
    // The back's case: B started early, beside A — the link no longer binds A.
    const lines = [
      line('A', '2026-12-01', '2026-12-10', { progress: 50, actualStart: '2026-12-01' }),
      line('B', '2026-12-11', '2027-03-31', { progress: 10, actualStart: '2026-12-05' }),
    ];
    const today = '2026-12-11';
    const unlinked = expectedSchedule(lines, [], today);
    const linked = expectedSchedule(lines, [link('A', 'B')], today);
    expect(unlinked.lines.get('A')).toMatchObject({ expectedEnd: '2026-12-22', totalFloat: 52, critical: false });
    expect(linked.lines.get('A')).toEqual(unlinked.lines.get('A'));
    expect(linked.lines.get('B')).toEqual(unlinked.lines.get('B'));
  });

  it('a successor in a loop binds no predecessor going backwards either', () => {
    // C → A, with A ⇄ B a loop read defensively: C keeps the float it has alone.
    const lines = [line('C', '2027-03-15', '2027-03-16'), line('A', '2027-03-20', '2027-03-21'), line('B', '2027-03-25', '2027-03-30')];
    const alone = expectedSchedule(lines, [link('A', 'B'), link('B', 'A')], TODAY);
    const linked = expectedSchedule(lines, [link('A', 'B'), link('B', 'A'), link('C', 'A')], TODAY);
    expect(alone.lines.get('C')!.totalFloat).toBe(14);
    expect(linked.lines.get('C')).toEqual(alone.lines.get('C'));
  });

  it('gives the float of a line beside the critical path', () => {
    // A (5 days) → C ; B (2 days) → C : B may slip 3 days.
    const lines = [line('A', '2027-03-15', '2027-03-19'), line('B', '2027-03-15', '2027-03-16'), line('C', '2027-03-20', '2027-03-21')];
    const schedule = expectedSchedule(lines, [link('A', 'C'), link('B', 'C')], TODAY);
    expect(schedule.lines.get('A')).toMatchObject({ totalFloat: 0, critical: true });
    expect(schedule.lines.get('B')).toMatchObject({ totalFloat: 3, critical: false });
    expect(schedule.lines.get('C')).toMatchObject({ totalFloat: 0, critical: true });
  });

  it('reads a loop defensively: its links carry nothing, nothing hangs', () => {
    // Followed, either link would push the other line past the 16th.
    const lines = [line('A', '2027-03-15', '2027-03-16'), line('B', '2027-03-15', '2027-03-16')];
    const schedule = expectedSchedule(lines, [link('A', 'B'), link('B', 'A')], TODAY);
    expect(schedule.lines.get('A')).toMatchObject({ expectedStart: '2027-03-15', pushedBy: null });
    expect(schedule.lines.get('B')).toMatchObject({ expectedStart: '2027-03-15', pushedBy: null });
  });

  it('walks lines and links a bounded number of times: 1 line, then 2 000 linked, counted', () => {
    const one = { steps: 0 };
    expectedSchedule([line('A', '2027-03-15', '2027-03-16')], [], TODAY, one);
    const lines = Array.from({ length: TASK_LINKS_MAX + 1 }, (_, at) => line(`L${at}`, '2027-03-15', '2027-03-15'));
    const links = Array.from({ length: TASK_LINKS_MAX }, (_, at) => link(`L${at}`, `L${at + 1}`));
    const many = { steps: 0 };
    const schedule = expectedSchedule(lines, links, TODAY, many);
    // Each line a few times, each link a few times: linear, never squared.
    expect(many.steps).toBeLessThanOrEqual(3 * lines.length + 4 * links.length);
    expect(many.steps / one.steps).toBeLessThan(lines.length * 3);
    // 2 001 one-day lines in a row: 2 000 days after the first.
    expect(schedule.end).toBe('2032-09-04');
  });
});

describe('scheduleAlerts', () => {
  it('« not started » once its planned start passed with no fact; « pushed » names the predecessor', () => {
    const lines = [line('A', '2027-03-01', '2027-03-05'), line('B', '2027-03-11', '2027-03-12'), line('C', '2027-03-20', '2027-03-21')];
    const schedule = expectedSchedule(lines, [link('A', 'B')], TODAY);
    expect(scheduleAlerts(lines, schedule, TODAY)).toEqual([
      { kind: ScheduleAlertKind.NOT_STARTED, taskId: 'A', causeTaskId: null },
      { kind: ScheduleAlertKind.PUSHED, taskId: 'B', causeTaskId: 'A' },
    ]);
  });

  it('says nothing of a started or finished line, nor of a line pushed within its own dates', () => {
    const lines = [
      line('A', '2027-03-01', '2027-03-20', { progress: 50, actualStart: '2027-03-01' }),
      line('B', '2027-03-01', '2027-03-05', { progress: 100, actualEnd: '2027-03-05' }),
      line('C', '2027-03-15', '2027-03-30'),
      line('D', '2027-03-12', '2027-03-28'),
    ];
    // C follows B, finished long ago: not pushed. D starts after today: not late yet.
    const schedule = expectedSchedule(lines, [link('B', 'C')], TODAY);
    expect(scheduleAlerts(lines, schedule, TODAY)).toEqual([]);
  });
});
