import { describe, expect, it } from 'vitest';
import { moneyKeysIn } from '../costs/cost-rules';
import { ControlResult } from '../enums/control.enums';
import { ExpenseType } from '../enums/expense.enums';
import { SignatureMode } from '../enums/measurement.enums';
import {
  ACTIVITY_EXPENSE_TYPES,
  ACTIVITY_KINDS,
  ACTIVITY_OUTSIDE_KINDS,
  ACTIVITY_PARAMS,
  ACTIVITY_SUBJECT,
  type ActivityKind,
  type ActivityParams,
  type IActivityItem,
} from '../interfaces/activity.interface';
import { activityForOutside, activityParamsProblems, isActivityKind, knownActivity } from './activity-rules';

/** One right `params` for each kind — typed, so the contract's types are checked too. */
const SAMPLE: ActivityParams = {
  'timesheet.validated': { date: '2026-12-07', present: 12, absent: 2 },
  'timesheet.corrected': { date: '2026-12-05' },
  'task.done': {},
  'task.reopened': {},
  'quantity.recorded': { quantity: 120, unit: 'ml', pkStartM: 1200, pkEndM: null },
  'control.checked': { result: ControlResult.ACCEPTED, photoCount: 3 },
  'expense.recorded': { type: ExpenseType.FUEL },
  'expense.cancelled': { type: ExpenseType.REPAIR },
  'consumption.recorded': { quantity: 12.5, unit: 't' },
  'equipment.assigned': { from: '2026-12-08', to: null },
  'equipment.released': { date: '2026-12-20' },
  'equipment.logged': { date: '2026-12-09', hours: 7.5 },
  'plan.edited': { action: 'moved', start: '2026-12-10', end: '2026-12-24' },
  'delivery.received': { quantity: 30, unit: 't', order: 'BC 2026-0042' },
  'journal.noted': { date: '2026-12-07' },
  'measurement.submitted': { number: 3, periodEnd: '2026-11-30' },
  'measurement.signed': { number: 3, mode: SignatureMode.OFFLINE },
  'measurement.refused': { number: 3 },
};

const item = <K extends ActivityKind>(kind: K, more: Partial<IActivityItem> = {}): IActivityItem =>
  ({
    id: 'e1',
    kind,
    occurredAt: '2026-12-07T09:00:00.000Z',
    actor: { id: 'u-staff', label: 'Hedi Jaziri' },
    task: { id: 't1', label: 'Bordures' },
    subjectLabel: 'Bordures T2',
    subjectId: 's1',
    params: SAMPLE[kind],
    ...more,
  }) as IActivityItem;

/** Words a key may not hold: a person's or a thing's name, a free text — they have their own fields, or none. */
const NAME_OR_TEXT = ['label', 'name', 'by', 'reason', 'note', 'text', 'comment', 'motif'];

describe('the activity contract', () => {
  it('lists the params of every kind, and nothing else', () => {
    expect(Object.keys(ACTIVITY_PARAMS).sort()).toEqual([...ACTIVITY_KINDS].sort());
    expect(new Set(ACTIVITY_KINDS).size).toBe(ACTIVITY_KINDS.length);
  });

  it('no key of any kind names money (docs/26 §1)', () => {
    expect(moneyKeysIn(ACTIVITY_PARAMS)).toEqual([]);
  });

  it('no key of any kind names a person, a thing, or holds a free text — names go by actor, subjectLabel and task', () => {
    const named = ACTIVITY_KINDS.flatMap((kind) =>
      Object.keys(ACTIVITY_PARAMS[kind]).filter((key) => NAME_OR_TEXT.some((word) => key.toLowerCase().includes(word))).map((key) => `${kind}.${key}`),
    );
    expect(named).toEqual([]);
  });

  it('an advance is never an expense the feed names: it is pay', () => {
    expect(ACTIVITY_EXPENSE_TYPES).not.toContain(ExpenseType.ADVANCE);
    expect(activityParamsProblems('expense.recorded', { type: ExpenseType.ADVANCE })).toEqual(['type']);
  });

  it('an outside party sees the progress, the plan and the statements — never the site’s people, money, machines or stock', () => {
    expect([...ACTIVITY_OUTSIDE_KINDS].sort()).toEqual(
      ['control.checked', 'measurement.refused', 'measurement.signed', 'measurement.submitted', 'plan.edited', 'quantity.recorded', 'task.done', 'task.reopened'],
    );
  });
});

describe('activityParamsProblems', () => {
  it.each(ACTIVITY_KINDS)('%s: its sample is right', (kind) => {
    expect(activityParamsProblems(kind, SAMPLE[kind])).toEqual([]);
  });

  it('a key missing, a key not listed — a reason slipped in is refused', () => {
    expect(activityParamsProblems('timesheet.validated', { date: '2026-12-07', present: 12 })).toEqual(['absent']);
    expect(activityParamsProblems('task.reopened', { reason: 'mal posé' })).toEqual(['reason']);
  });

  it.each([
    ['a day not a day', 'journal.noted', { date: '07/12/2026' }, ['date']],
    ['a day that does not exist', 'journal.noted', { date: '2026-13-40' }, ['date']],
    ['a count with a fraction', 'measurement.refused', { number: 2.5 }, ['number']],
    ['a count below 0', 'timesheet.validated', { date: '2026-12-07', present: -1, absent: 0 }, ['present']],
    ['a quantity not finite', 'consumption.recorded', { quantity: Number.POSITIVE_INFINITY, unit: 't' }, ['quantity']],
    ['a quantity as text', 'consumption.recorded', { quantity: '12', unit: 't' }, ['quantity']],
    ['a unit too long to be one', 'consumption.recorded', { quantity: 1, unit: 'tonnes de grave concassée' }, ['unit']],
    ['an empty unit', 'consumption.recorded', { quantity: 1, unit: ' ' }, ['unit']],
    ['a reference too long to be one', 'delivery.received', { quantity: 1, unit: 't', order: 'x'.repeat(33) }, ['order']],
    ['a code off its list', 'control.checked', { result: 'maybe', photoCount: 0 }, ['result']],
    ['null where the key is never null', 'equipment.assigned', { from: null, to: null }, ['from']],
  ] as const)('%s', (_case, kind, params, problems) => {
    expect(activityParamsProblems(kind, params)).toEqual(problems);
  });

  it('null where the key allows it', () => {
    expect(activityParamsProblems('delivery.received', { quantity: 1, unit: 't', order: null })).toEqual([]);
  });

  it.each([null, [], 'x'])('params that are not an object (%p)', (params) => {
    expect(activityParamsProblems('task.done', params)).toEqual(['params']);
  });
});

describe('knownActivity', () => {
  it('a kind this client does not know yet is skipped, not shown half', () => {
    expect(isActivityKind('payroll.closed')).toBe(false);
    expect(knownActivity({ ...item('task.done'), kind: 'weather.changed', params: {} })).toBeNull();
  });

  it('a known kind with params off the contract is skipped too', () => {
    expect(knownActivity({ ...item('journal.noted'), params: { date: '2026-12-07', text: 'x' } })).toBeNull();
  });

  it('a known kind, as listed, is kept as it came', () => {
    const one = item('quantity.recorded');
    expect(knownActivity(one)).toBe(one);
  });
});

describe('activityForOutside', () => {
  it.each(ACTIVITY_KINDS.filter((kind) => !ACTIVITY_OUTSIDE_KINDS.includes(kind)))('%s: not theirs to see', (kind) => {
    expect(activityForOutside(item(kind), 'u-engineer')).toBeNull();
  });

  it('an employee who acted is never named — a paper signature’s recorder neither', () => {
    expect(activityForOutside(item('measurement.signed'), 'u-engineer')!.actor).toBeNull();
    expect(activityForOutside(item('task.done'), 'u-engineer')!.actor).toBeNull();
  });

  it('no kind they see names a worker, a material or a machine', () => {
    expect(ACTIVITY_OUTSIDE_KINDS.map((kind) => ACTIVITY_SUBJECT[kind]).filter((subject) => subject !== null && !['contractLine', 'control'].includes(subject))).toEqual([]);
  });

  it.each([
    ['task.done', null],
    ['measurement.signed', null],
    ['quantity.recorded', 'Bordures T2'],
    ['control.checked', 'Bordures T2'],
  ] as const)('%s: the subject’s name only for a contract line or a check', (kind, label) => {
    expect(activityForOutside(item(kind), 'u-engineer')!.subjectLabel).toBe(label);
  });

  it('their own act is shown as theirs', () => {
    const own = item('measurement.refused', { actor: { id: 'u-engineer', label: 'Ing. Mansour' } });
    expect(activityForOutside(own, 'u-engineer')!.actor).toEqual({ id: 'u-engineer', label: 'Ing. Mansour' });
  });

  it('the plan line’s name stays: they read the plan already; no link, and a field the contract does not list never passes', () => {
    const seen = activityForOutside({ ...item('quantity.recorded'), enteredByLabel: 'Hedi' } as unknown as IActivityItem, 'u-engineer')!;
    expect(seen.task).toEqual({ id: 't1', label: 'Bordures' });
    expect(seen.subjectId).toBeNull();
    expect(Object.keys(seen).sort()).toEqual(['actor', 'id', 'kind', 'occurredAt', 'params', 'subjectId', 'subjectLabel', 'task']);
  });
});
