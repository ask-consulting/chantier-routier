import { ControlResult } from '../enums/control.enums';
import { describe, expect, it } from 'vitest';
import { FigureAlertKind } from '../enums/cost.enums';
import { MaterialUnit } from '../enums/material.enums';
import { PlanNodeLevel } from '../enums/plan.enums';
import { daysPastContractualEnd, expectedLatePenaltyOf } from '../contract/worksite-contract-rules';
import type { IWorksiteTask } from '../interfaces/worksite-plan.interface';
import { moneyKeysIn } from './cost-rules';
import { materialFigures, planFigures, siteToday } from './figures';

const line = (id: string, over: Partial<IWorksiteTask> = {}): IWorksiteTask => ({
  id,
  level: PlanNodeLevel.TASK,
  label: id,
  isControl: false,
  plannedStart: '2026-12-01',
  plannedEnd: '2026-12-20',
  progress: 0,
  children: [],
  ...over,
});

describe('the forecast from the actual start (docs/33 §3.3) — what moves for a worksite already running', () => {
  const TODAY = '2026-12-10';
  const forecastOf = (over: Partial<IWorksiteTask>, tree?: (leaf: IWorksiteTask) => IWorksiteTask[]) => {
    const leaf = line('t', over);
    const figures = planFigures(tree ? tree(leaf) : [leaf], TODAY);
    return figures.tasks.find((task) => task.taskId === 't')!.forecastEnd;
  };
  // Before docs/33: from the planned start, whatever the facts said.
  const before = (over: Partial<IWorksiteTask>) => forecastOf({ ...over, actualStart: undefined });

  it('a line not started keeps its planned end — exactly as before', () => {
    expect(forecastOf({ actualStart: null })).toBe('2026-12-20');
    expect(forecastOf({ actualStart: null })).toBe(before({}));
  });

  it('progress with no dated fact (a percentage taken over) runs from the planned start — exactly as before', () => {
    expect(forecastOf({ progress: 40, actualStart: null })).toBe(before({ progress: 40 }));
    expect(forecastOf({ progress: 40 })).toBe('2026-12-25');
  });

  it('a line started on its planned day gives exactly the same end as before', () => {
    expect(forecastOf({ progress: 40, actualStart: '2026-12-01' })).toBe(before({ progress: 40 }));
  });

  it('started three days late, the same 40 % took fewer days: a quicker pace, an earlier end', () => {
    // Before: 10 days for 40 % → 25 days from the 1st, the 25th — the pace counted days not worked.
    expect(before({ progress: 40 })).toBe('2026-12-25');
    // Now: 7 days for 40 % → 17.5, so 18 days from the 4th, the 21st.
    expect(forecastOf({ progress: 40, actualStart: '2026-12-04' })).toBe('2026-12-21');
  });

  it('started early, the same 40 % took more days: a slower pace, a later end', () => {
    // 15 days for 40 % → 37.5, so 38 days from 26 November, 2 January — the 25th before.
    expect(forecastOf({ progress: 40, actualStart: '2026-11-26' })).toBe('2027-01-02');
  });

  it('with no planned start but facts, it gets a forecast from its first fact', () => {
    expect(before({ plannedStart: null, plannedEnd: null, progress: 50 })).toBeNull();
    // 5 days for 50 %: 10 days from the 6th.
    expect(forecastOf({ plannedStart: null, plannedEnd: null, progress: 50, actualStart: '2026-12-06' })).toBe('2026-12-15');
  });

  it('a phase starts with its earliest line: its own forecast runs from there', () => {
    const phase = (leaf: IWorksiteTask) => [
      line('p', { level: PlanNodeLevel.PHASE, children: [leaf, line('u', { actualStart: '2026-12-06', progress: 20 })] }),
    ];
    const figures = planFigures(phase(line('t', { actualStart: '2026-12-04', progress: 60 })), TODAY);
    const unmoved = planFigures(phase(line('t', { progress: 60 })).map((p) => ({ ...p, children: p.children.map((c) => ({ ...c, actualStart: null })) })), TODAY);
    const phaseEnd = (f: typeof figures) => f.tasks.find((task) => task.taskId === 'p')!.forecastEnd;
    expect(phaseEnd(figures)).not.toBe(phaseEnd(unmoved));
    // From the 4th — the earliest of its two lines — at its rolled-up pace.
    const progress = figures.tasks.find((task) => task.taskId === 'p')!.progress;
    const days = Math.ceil((7 * 100) / progress) - 1;
    expect(phaseEnd(figures)).toBe(new Date(Date.parse('2026-12-04T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10));
  });

  it('drops late after a late start, and raises it after an early one', () => {
    const lateOf = (over: Partial<IWorksiteTask>) =>
      planFigures([line('t', { plannedEnd: '2026-12-22', ...over })], TODAY).alerts.some((alert) => alert.kind === FigureAlertKind.LATE);
    // From the 1st: 10 days for 40 % → the 25th, past the 22nd: late.
    expect(lateOf({ progress: 40 })).toBe(true);
    // Really started the 6th: 5 days for 40 % → 12.5, so 13 days, the 18th: no longer late.
    expect(lateOf({ progress: 40, actualStart: '2026-12-06' })).toBe(false);
    // From the 1st: 10 days for 50 % → the 20th: on time.
    expect(lateOf({ progress: 50 })).toBe(false);
    // Really started on 22 November: 19 days for 50 % → 38 days, 29 December: late.
    expect(lateOf({ progress: 50, actualStart: '2026-11-22' })).toBe(true);
  });
});

/**
 * The table of docs/33 §3.3, row by row and to the end of the chain: the
 * line's forecast, the worksite's, the late alert, and the penalties the
 * market sheet expects from it. `before`: the same line without its fact.
 */
describe('what the actual start moves, as far as the late penalties', () => {
  const TODAY = '2026-12-10';
  /** The market ends on 22 December; 100 DT a day, 1 000 DT at most. */
  const read = (over: Partial<IWorksiteTask>) => {
    const figures = planFigures([line('t', { plannedEnd: '2026-12-22', ...over })], TODAY);
    expect(figures.forecastEnd).toBe(figures.tasks[0]!.forecastEnd);
    const late = expectedLatePenaltyOf(daysPastContractualEnd('2026-12-22', figures.forecastEnd), 100_000, 1_000_000);
    return { end: figures.forecastEnd, late: figures.alerts.map((alert) => alert.kind), penalty: late?.amount ?? 0 };
  };
  const unmoved = { end: '2026-12-25', late: [FigureAlertKind.LATE], penalty: 300_000 };

  it.each([
    ['not started', { progress: 0 }, null, { end: '2026-12-22', late: [], penalty: 0 }, { end: '2026-12-22', late: [], penalty: 0 }],
    ['not started, yet with a fact', { progress: 0 }, '2026-12-04', { end: '2026-12-22', late: [], penalty: 0 }, { end: '2026-12-22', late: [], penalty: 0 }],
    ['progress without any dated fact', { progress: 40 }, null, unmoved, unmoved],
    ['started on the planned day', { progress: 40 }, '2026-12-01', unmoved, unmoved],
    ['started late', { progress: 40 }, '2026-12-04', unmoved, { end: '2026-12-21', late: [], penalty: 0 }],
    ['started early', { progress: 40 }, '2026-11-26', unmoved, { end: '2027-01-02', late: [FigureAlertKind.LATE], penalty: 1_000_000 }],
    ['started early, on time until then', { progress: 50 }, '2026-11-26', { end: '2026-12-20', late: [], penalty: 0 }, { end: '2026-12-25', late: [FigureAlertKind.LATE], penalty: 300_000 }],
    ['no planned dates, but facts', { progress: 50, plannedStart: null, plannedEnd: null }, '2026-12-01', { end: null, late: [], penalty: 0 }, { end: '2026-12-20', late: [], penalty: 0 }],
  ])('%s', (_, over, actualStart, before, after) => {
    expect(read(over)).toEqual(before);
    expect(read({ ...over, actualStart })).toEqual(after);
  });
});

describe('the plan block', () => {
  const tree = [
    line('phase', {
      level: PlanNodeLevel.PHASE,
      children: [
        line('slow', { progress: 40 }),
        line('done', { plannedEnd: '2026-12-05', progress: 100 }),
        line('check', { isControl: true, plannedStart: '2026-12-03', plannedEnd: '2026-12-04' }),
      ],
    }),
  ];
  const figures = planFigures(tree, '2026-12-10');

  it('gives every line, its parent, its rolled-up progress and its forecast', () => {
    expect(figures.tasks.map((task) => [task.taskId, task.parentId])).toEqual([
      ['phase', null],
      ['slow', 'phase'],
      ['done', 'phase'],
      ['check', 'phase'],
    ]);
    // 10 days for 40 %: 25 days, ending on the 25th.
    expect(figures.tasks.find((task) => task.taskId === 'slow')).toMatchObject({ progress: 40, forecastEnd: '2026-12-25', fragile: false });
    expect(figures.progress).toBeGreaterThan(0);
    expect(figures.plannedEnd).toBe('2026-12-20');
  });

  it('raises late on the slow line and the control left behind, a missing control on it — none on the finished one', () => {
    expect(figures.alerts).toEqual([
      { kind: FigureAlertKind.LATE, taskId: 'slow', materialId: null, label: 'slow' },
      { kind: FigureAlertKind.LATE, taskId: 'check', materialId: null, label: 'check' },
      { kind: FigureAlertKind.CONTROL_MISSING, taskId: 'check', materialId: null, label: 'check' },
    ]);
  });

  it('says a control refused at its latest check as refused — not as missing — and nothing once accepted after', () => {
    const check = (result: ControlResult, progress: number) =>
      line('check', { isControl: true, plannedStart: '2026-12-03', plannedEnd: '2026-12-20', progress, lastCheck: { result, checkedAt: '2026-12-08T09:00:00Z', checkedByLabel: 'Sami', comment: null, photoCount: 1, clockAdjusted: false } });
    expect(planFigures([check(ControlResult.REFUSED, 0)], '2026-12-10').alerts).toEqual([
      { kind: FigureAlertKind.CONTROL_REFUSED, taskId: 'check', materialId: null, label: 'check' },
    ]);
    expect(planFigures([check(ControlResult.ACCEPTED, 100)], '2026-12-10').alerts).toEqual([]);
    // A line that is no control raises nothing from a check.
    expect(planFigures([{ ...check(ControlResult.REFUSED, 50), isControl: false }], '2026-12-10').alerts).toEqual([]);
  });

  it('is empty for a worksite with no plan', () => {
    expect(planFigures([], '2026-12-10')).toEqual({ progress: 0, plannedEnd: null, forecastEnd: null, fragile: true, tasks: [], alerts: [] });
  });

  it('names no money', () => {
    expect(moneyKeysIn(figures)).toEqual([]);
  });
});

describe('the materials block', () => {
  const gravel = { materialId: 'g', labels: { fr: 'Grave' }, label: null, unit: MaterialUnit.TONNE };

  it('sums what was received per unit, against the needs in the catalog unit — 42 t for 35 t is too much', () => {
    const figures = materialFigures(
      [
        { ...gravel, quantity: 30 },
        { ...gravel, quantity: 12 },
        { ...gravel, unit: MaterialUnit.CUBIC_METRE, quantity: 5 },
      ],
      [
        { ...gravel, quantity: 20 },
        { ...gravel, quantity: 15 },
      ],
    );
    expect(figures.materials).toEqual([
      { materialId: 'g', labels: { fr: 'Grave' }, label: null, unit: MaterialUnit.CUBIC_METRE, received: 5, needed: 35, neededUnit: MaterialUnit.TONNE, comparable: false, overconsumed: false },
      { materialId: 'g', labels: { fr: 'Grave' }, label: null, unit: MaterialUnit.TONNE, received: 42, needed: 35, neededUnit: MaterialUnit.TONNE, comparable: true, overconsumed: true },
    ]);
    expect(figures.alerts).toEqual([{ kind: FigureAlertKind.OVERCONSUMPTION, taskId: null, materialId: 'g', label: null }]);
  });

  it('shows a material needed and not received yet, and one received that no task needs', () => {
    const figures = materialFigures([{ materialId: 's', labels: {}, label: 'Sable maison', unit: MaterialUnit.TONNE, quantity: 3 }], [{ ...gravel, quantity: 10 }]);
    expect(figures.materials.map((material) => [material.materialId, material.received, material.needed])).toEqual([
      ['g', 0, 10],
      ['s', 3, null],
    ]);
    expect(figures.alerts).toEqual([]);
  });
});

describe('the day on the site', () => {
  it('is Tunis’s', () => {
    expect(siteToday(new Date('2026-12-05T23:30:00Z'))).toBe('2026-12-06');
  });
});
