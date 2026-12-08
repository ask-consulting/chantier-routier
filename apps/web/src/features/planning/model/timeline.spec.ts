import { describe, expect, it } from 'vitest';
import { PlanNodeLevel, type IWorksiteTask } from '@chantia/shared';
import { barPixels, clampTree, keepLayout, parentIds, readLayout, ticks, TREE_DEFAULT, TREE_MIN } from './timeline';

const node = (id: string, children: IWorksiteTask[] = []): IWorksiteTask => ({
  id,
  level: PlanNodeLevel.TASK,
  label: id,
  isControl: false,
  plannedStart: null,
  plannedEnd: null,
  progress: 0,
  children,
});
const WINDOW = { start: '2026-12-28', end: '2027-02-02' };

describe('the timeline', () => {
  it('draws a period from the start of its first day to the end of its last, at each zoom', () => {
    expect(barPixels(WINDOW, '2026-12-28', '2026-12-28', 'day')).toEqual({ left: 0, width: 32 });
    expect(barPixels(WINDOW, '2026-12-30', '2027-01-05', 'week')).toEqual({ left: 24, width: 84 });
    expect(barPixels(WINDOW, '2027-01-01', '2027-01-31', 'month')).toEqual({ left: 16, width: 124 });
  });

  it('marks each day, each Monday or each first of the month — across a new year', () => {
    expect(ticks({ start: '2026-12-30', end: '2027-01-02' }, 'day')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
    expect(ticks(WINDOW, 'week')).toEqual(['2026-12-28', '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25', '2027-02-01']);
    expect(ticks(WINDOW, 'month')).toEqual(['2027-01-01', '2027-02-01']);
  });

  it('opens every line with lines under it, at every level', () => {
    expect(parentIds([node('p', [node('t', [node('s')]), node('u')])])).toEqual(['p', 't']);
  });
});

describe('the tree’s width', () => {
  it('stays readable, and never takes more than half the room', () => {
    expect(clampTree(40, 1200)).toBe(TREE_MIN);
    expect(clampTree(900, 1200)).toBe(600);
    expect(clampTree(300, 200)).toBe(TREE_MIN);
  });

  it('is kept for the tab, and read back only as written', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
    expect(readLayout(storage)).toEqual({ width: TREE_DEFAULT, hidden: false });
    keepLayout(storage, { width: 340, hidden: true });
    expect(readLayout(storage)).toEqual({ width: 340, hidden: true });
    for (const kept of ['{', '"x"', '{"width":"300","hidden":false}', '{"width":300}', '{"width":1e999,"hidden":false}']) {
      store.set('chantia.planning.tree', kept);
      expect(readLayout(storage)).toEqual({ width: TREE_DEFAULT, hidden: false });
    }
    expect(readLayout(undefined)).toEqual({ width: TREE_DEFAULT, hidden: false });
  });
});
