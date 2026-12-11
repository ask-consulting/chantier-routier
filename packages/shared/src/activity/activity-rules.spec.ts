import { describe, expect, it } from 'vitest';
import { moneyKeysIn } from '../costs/cost-rules';
import { ControlResult } from '../enums/control.enums';
import { ExpenseType } from '../enums/expense.enums';
import { HseEventKind } from '../enums/hse.enums';
import { Permission } from '../enums/permission.enums';
import { SignatureMode } from '../enums/measurement.enums';
import {
  ACTIVITY_EXPENSE_TYPES,
  ACTIVITY_KINDS,
  ACTIVITY_OPEN,
  ACTIVITY_OUTSIDE_KINDS,
  ACTIVITY_OUTSIDE_SUBJECTS,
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
  'hse.reported': { kind: HseEventKind.NEAR_MISS },
  'safety_talk.held': { topic: 'other' },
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

  it('never the site’s measured quantities to an outside party: added up, they are what a statement hides from them', () => {
    expect(ACTIVITY_OUTSIDE_KINDS).not.toContain('quantity.recorded');
  });

  it('no kind an outside party sees carries a quantity or a unit, whatever its name', () => {
    const found = ACTIVITY_OUTSIDE_KINDS.flatMap((kind) =>
      Object.entries(ACTIVITY_PARAMS[kind] as Record<string, { shape: unknown }>)
        .filter(([key, rule]) => /quantit|unit/i.test(key) || rule.shape === 'quantity' || rule.shape === 'unit')
        .map(([key]) => `${kind}.${key}`),
    );
    expect(found).toEqual([]);
  });

  it.each(['2026-12-07T09:00:00Z', '2026-12-07T09:00:00.123Z', '2026-12-07T10:00:00+01:00'])('an instant with its offset is read: %s', (occurredAt) => {
    expect(knownActivity({ ...item('task.done'), occurredAt })).not.toBeNull();
  });

  it('an outside party sees the progress, the plan and the statements — never the site’s people, money, machines or stock', () => {
    expect([...ACTIVITY_OUTSIDE_KINDS].sort()).toEqual(
      ['control.checked', 'measurement.refused', 'measurement.signed', 'measurement.submitted', 'plan.edited', 'task.done', 'task.reopened'],
    );
  });
});

describe('the safety kinds (docs/36 §7.1)', () => {
  it('a report carries its kind alone — no severity, no victim, no text — and names no subject', () => {
    expect(Object.keys(ACTIVITY_PARAMS['hse.reported'])).toEqual(['kind']);
    expect(ACTIVITY_SUBJECT['hse.reported']).toBeNull();
    expect(activityParamsProblems('hse.reported', { kind: HseEventKind.ACCIDENT, severity: 'serious' })).toEqual(['severity']);
    expect(activityParamsProblems('hse.reported', { kind: 'fire' })).toEqual(['kind']);
  });

  it('a talk carries the topic’s code — a free text is `other`, never the text', () => {
    expect(Object.keys(ACTIVITY_PARAMS['safety_talk.held'])).toEqual(['topic']);
    expect(ACTIVITY_SUBJECT['safety_talk.held']).toBeNull();
    expect(activityParamsProblems('safety_talk.held', { topic: 'heat' })).toEqual([]);
    expect(activityParamsProblems('safety_talk.held', { topic: 'Vent fort' })).toEqual(['topic']);
    expect(activityParamsProblems('safety_talk.held', { topic: 'heat', participants: 4 })).toEqual(['participants']);
  });

  it('never to an outside party; their source opens under hse:read only', () => {
    for (const kind of ['hse.reported', 'safety_talk.held'] as const) {
      expect(ACTIVITY_OUTSIDE_KINDS).not.toContain(kind);
      expect(activityForOutside(item(kind), 'u-engineer')).toBeNull();
      expect(ACTIVITY_OPEN[kind]).toBe(Permission.HSE_READ);
    }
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

  it.each([
    ['a mark turning text around', '\u202Et'],
    ['a line break', 'm\n3'],
    ['a line separator', 'm\u20283'],
    ['a control character', 't\u0007'],
    ['spaces around', ' t'],
  ])('a unit or a reference with %s: refused', (_case, odd) => {
    expect(activityParamsProblems('delivery.received', { quantity: 1, unit: odd, order: `${odd}1` })).toEqual(['unit', 'order']);
  });

  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])('a key out of JSON.parse named %s: a key not listed', (key) => {
    const params: unknown = JSON.parse(`{"date": "2026-12-07", "${key}": "x"}`);
    expect(activityParamsProblems('journal.noted', params)).toEqual([key]);
  });

  it('a key the contract lists, missing but found on the prototype: missing', () => {
    expect(activityParamsProblems('journal.noted', Object.create({ date: '2026-12-07' }))).toEqual(['date']);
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

  it.each([
    ['an actor without a label', { actor: { id: 'u1' } }],
    ['an actor that is a text', { actor: 'Hedi' }],
    ['a task whose id is a number', { task: { id: 7, label: 'Bordures' } }],
    ['a subject’s label that is not text', { subjectLabel: 12 }],
    ['a link that is not text', { subjectId: { id: 's1' } }],
    ['an instant that is not one', { occurredAt: 'hier' }],
    ['an instant without its offset', { occurredAt: '2026-12-07T09:00:00' }],
    ['a day for an instant', { occurredAt: '2026-12-07' }],
    ['an instant Date.parse reads loosely', { occurredAt: 'Mon, 07 Dec 2026 09:00:00 GMT' }],
    ['an instant that does not exist', { occurredAt: '2026-13-40T09:00:00Z' }],
    ['an id that is not text', { id: 1 }],
  ])('%s: skipped', (_case, more) => {
    expect(knownActivity({ ...item('task.done'), ...more } as never)).toBeNull();
  });

  it('a field this client does not know, on the event, its actor or its plan line: shown, without it', () => {
    const one = item('task.done');
    const received = { ...one, mood: 'happy', actor: { ...one.actor!, phone: '+216 00 000 000' }, task: { ...one.task!, budget: 1 } } as never;
    const shown = knownActivity(received)!;
    expect(shown).toEqual(one);
    expect(shown).not.toBe(received);
  });

  it('a field this client does not know inside params: skipped — a new key is a new kind', () => {
    expect(knownActivity({ ...item('task.done'), params: { why: 'x' } } as never)).toBeNull();
  });

  it('a field missing: skipped', () => {
    const { subjectId: _gone, ...rest } = item('task.done');
    expect(knownActivity(rest as never)).toBeNull();
  });

  it('a known kind, as listed, is kept as it came', () => {
    const one = item('quantity.recorded');
    expect(knownActivity(one)).toEqual(one);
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

  it('no kind they see names a worker, a material, a machine or a contract line', () => {
    expect(ACTIVITY_OUTSIDE_KINDS.map((kind) => ACTIVITY_SUBJECT[kind]).filter((subject) => subject !== null)).toEqual([]);
    expect(ACTIVITY_OUTSIDE_SUBJECTS).toEqual([]);
  });

  it.each([
    ['task.done', null],
    ['measurement.signed', null],
    ['control.checked', null],
  ] as const)('%s: the subject’s name only for a contract line or a check', (kind, label) => {
    expect(activityForOutside(item(kind), 'u-engineer')!.subjectLabel).toBe(label);
  });

  it('their own act is shown as theirs', () => {
    const own = item('measurement.refused', { actor: { id: 'u-engineer', label: 'Ing. Mansour' } });
    expect(activityForOutside(own, 'u-engineer')!.actor).toEqual({ id: 'u-engineer', label: 'Ing. Mansour' });
  });

  it('the plan line’s name stays: they read the plan already; no link, and a field the contract does not list never passes', () => {
    const seen = activityForOutside({ ...item('control.checked'), enteredByLabel: 'Hedi' } as unknown as IActivityItem, 'u-engineer')!;
    expect(seen.task).toEqual({ id: 't1', label: 'Bordures' });
    expect(seen.subjectId).toBeNull();
    expect(Object.keys(seen).sort()).toEqual(['actor', 'id', 'kind', 'occurredAt', 'params', 'subjectId', 'subjectLabel', 'task']);
  });

  it('params, the plan line and the actor are rebuilt too: a key slipped into them never passes', () => {
    const slipped = {
      ...item('control.checked', { actor: { id: 'u-engineer', label: 'Ing. Mansour' } }),
      params: { ...SAMPLE['control.checked'], operatorName: 'Hedi' },
      task: { id: 't1', label: 'Bordures', budget: 1 },
    } as unknown as IActivityItem;
    const seen = activityForOutside({ ...slipped, actor: { id: 'u-engineer', label: 'Ing. Mansour', phone: '+216' } } as unknown as IActivityItem, 'u-engineer')!;
    expect(seen.params).toEqual(SAMPLE['control.checked']);
    expect(seen.task).toEqual({ id: 't1', label: 'Bordures' });
    expect(seen.actor).toEqual({ id: 'u-engineer', label: 'Ing. Mansour' });
  });
});
