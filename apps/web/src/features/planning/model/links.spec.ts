import { describe, expect, it } from 'vitest';
import { ApiError, PlanNodeLevel, TaskLinkKind, type ITaskLink, type IWorksiteTask } from '@chantia/shared';
import { arrowPath, linkArrows, linkErrorKey, linksInto, lowestLines, planSchedule } from './links';

const line = (id: string, over: Partial<IWorksiteTask> = {}): IWorksiteTask => ({
  id,
  level: PlanNodeLevel.TASK,
  label: id,
  isControl: false,
  plannedStart: '2027-01-04',
  plannedEnd: '2027-01-08',
  progress: 0,
  children: [],
  ...over,
});
const link = (id: string, predecessorId: string, successorId: string, lagDays = 0): ITaskLink => ({ id, predecessorId, successorId, kind: TaskLinkKind.FINISH_START, lagDays });

describe('the links of a planning, read by the web', () => {
  it('schedules the lowest lines only, from their actual dates', () => {
    const tree = [line('phase', { level: PlanNodeLevel.PHASE, children: [line('a', { progress: 40, actualStart: '2027-01-06' }), line('b')] })];
    expect(lowestLines(tree).map((task) => task.id)).toEqual(['a', 'b']);
    const schedule = planSchedule(tree, [], '2027-01-10');
    expect(schedule.lines.has('phase')).toBe(false);
    // From the 6th — its actual start — not the 4th: 5 days for 40 %.
    expect(schedule.lines.get('a')).toMatchObject({ expectedStart: '2027-01-06', state: 'started' });
  });

  it('lists what each line waits for', () => {
    const into = linksInto([link('l1', 'a', 'c'), link('l2', 'b', 'c'), link('l3', 'a', 'b')]);
    expect(into.get('c')?.map((each) => each.predecessorId)).toEqual(['a', 'b']);
    expect(into.get('a')).toBeUndefined();
  });

  it('draws an arrow between rows shown and dated only', () => {
    const rowY = new Map([
      ['a', 48],
      ['b', 80],
    ]);
    const place = (id: string) => (id === 'undated' ? null : { left: id === 'a' ? 10 : 70, width: 50 });
    const arrows = linkArrows([link('shown', 'a', 'b'), link('folded', 'a', 'hidden'), link('undated', 'undated', 'b')], rowY, place);
    expect(arrows).toEqual([{ id: 'shown', fromX: 60, fromY: 48, toX: 70, toY: 80 }]);
    expect(arrowPath(arrows[0]!)).toBe('M 60 48 V 80 H 70');
  });

  it('reads a refused link: the loop by its labels, said cut beyond twenty', () => {
    const cycle = new ApiError(409, 'x', [{ field: 'predecessorId', code: 'form.errors.linkCycle', message: 'x', params: { path: ['A', 'B', 'A'], truncated: true } }]);
    expect(linkErrorKey(cycle)).toEqual({ key: 'cycle', path: ['A', 'B', 'A'], truncated: true });
    // Labels that are not strings are dropped, never shown as « [object Object] ».
    const odd = new ApiError(409, 'x', [{ field: 'predecessorId', code: 'form.errors.linkCycle', message: 'x', params: { path: ['A', { x: 1 }] } }]);
    expect(linkErrorKey(odd)).toEqual({ key: 'cycle', path: ['A'], truncated: false });
    const code = (value: string) => linkErrorKey(new ApiError(409, 'x', [{ field: 'x', code: value, message: 'x' }])).key;
    expect(code('form.errors.linkExists')).toBe('exists');
    expect(code('form.errors.linkLimit')).toBe('limit');
    expect(code('form.errors.linkNotLeaf')).toBe('notLeaf');
    expect(code('form.errors.linkLagRange')).toBe('lag');
    expect(code('form.errors.linkSelf')).toBe('self');
    expect(code('form.errors.worksiteCompleted')).toBe('completed');
    expect(code('form.errors.other')).toBe('failed');
    expect(linkErrorKey(new ApiError(404, 'x')).key).toBe('gone');
    expect(linkErrorKey(new Error('network')).key).toBe('failed');
  });
});
