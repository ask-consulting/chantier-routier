import { EQUIPMENT_LOG_ERRORS as E, EQUIPMENT_LOG_LIMITS } from '@chantia/shared';
import { formatQuantity } from '@/features/deliveries/model/delivery';
import { ar } from '@/shared/i18n/messages/ar';
import { fr } from '@/shared/i18n/messages/fr';
import { siteDay } from '@/features/attendance/model/attendance';
import { dayBefore } from '@/features/quantities/model/quantity';
import { checkEntry, neighboursOf, numberOf, type Typed } from './entry';
import { REFUSALS } from './log';

const today = siteDay();
const yesterday = dayBefore(today);
const typed = (more: Partial<Typed> = {}): Typed => ({ meter: '', running: '', breakdown: '', tank: '', station: '', note: '', ...more });
const none = { previous: null, next: null };

describe('a number as typed on site', () => {
  it.each([
    ['7', 7],
    ['7,5', 7.5],
    ['4 512,5', 4512.5],
    ['4 512', 4512],
    ['', null],
    ['  ', null],
    ['sept', 'invalid'],
    ['-1', 'invalid'],
    ['7,5,5', 'invalid'],
  ])('%p reads as %p', (text, read) => {
    expect(numberOf(text)).toBe(read);
  });
});

describe('the entry, checked as the API will (docs/30 §3)', () => {
  it('empty hours are none, an empty meter or fuel not read, a blank note none', () => {
    expect(checkEntry(typed({ note: '   ' }), today, new Date(), none)).toEqual({
      ok: true,
      values: { meterReading: null, runningHours: 0, breakdownHours: 0, tankLiters: null, stationLiters: null, note: null },
    });
  });

  it('a good evening, the note trimmed', () => {
    expect(checkEntry(typed({ meter: '4 512', running: '7', breakdown: '1', tank: '100', station: '20', note: ' flexible ' }), today, new Date(), none)).toEqual({
      ok: true,
      values: { meterReading: 4512, runningHours: 7, breakdownHours: 1, tankLiters: 100, stationLiters: 20, note: 'flexible' },
    });
  });

  it('what cannot be read is said on its field — never sent as a guess', () => {
    const checked = checkEntry(typed({ meter: 'x', running: 'sept', tank: '?' }), today, new Date(), none);
    expect(checked.ok ? [] : checked.problems.map((problem) => [problem.field, problem.code])).toEqual([
      ['meterReading', E.meterInvalid],
      ['runningHours', E.hoursInvalid],
      ['tankLiters', E.fuelOutOfRange],
    ]);
  });

  it('each fuel source on its own field; both together above the day’s bound, said on the station’s', () => {
    const station = checkEntry(typed({ running: '7', station: '?' }), today, new Date(), none);
    expect(station.ok ? [] : station.problems.map((problem) => [problem.field, problem.code])).toEqual([['stationLiters', E.fuelOutOfRange]]);
    const max = EQUIPMENT_LOG_LIMITS.fuelMax;
    const over = checkEntry(typed({ running: '7', tank: String(max - 100), station: '100,1' }), today, new Date(), none);
    expect(over.ok ? [] : over.problems.map((problem) => [problem.field, problem.code])).toEqual([['stationLiters', E.fuelOverDay]]);
    expect(checkEntry(typed({ running: '7', tank: String(max - 100), station: '100' }), today, new Date(), none).ok).toBe(true);
  });

  it('the meter against its neighbours: going back is said', () => {
    const checked = checkEntry(typed({ meter: '4500', running: '7' }), today, new Date(), { previous: { reading: 4505.5, on: yesterday }, next: null });
    expect(checked.ok ? null : checked.problems[0]?.code).toBe(E.meterBackwards);
  });
});

describe('the meter’s neighbours, the queue’s included', () => {
  const machine = { equipmentId: 'niv-1', previousMeter: { reading: 4400, on: '2026-12-01' }, nextMeter: { reading: 4700, on: '2026-12-20' } };
  const queued = (date: string, meterReading: number | null, more: object = {}) => ({ equipmentId: 'niv-1', date, meterReading, ...more });

  it('the API’s, when the queue holds nothing closer', () => {
    expect(neighboursOf(machine, [], '2026-12-10')).toEqual({ previous: machine.previousMeter, next: machine.nextMeter });
  });

  it('a reading waiting in the queue, closer on either side, takes their place', () => {
    const queue = [queued('2026-12-08', 4450), queued('2026-12-09', 4470), queued('2026-12-12', 4530), queued('2026-12-15', 4600)];
    expect(neighboursOf(machine, queue, '2026-12-10')).toEqual({ previous: { reading: 4470, on: '2026-12-09' }, next: { reading: 4530, on: '2026-12-12' } });
  });

  it('never a refused one, one without a meter, the same day, nor another machine', () => {
    const queue = [queued('2026-12-09', 4470, { refused: 'meterJump' }), queued('2026-12-09', null), queued('2026-12-10', 4480), { ...queued('2026-12-09', 4490), equipmentId: 'cyl-1' }];
    expect(neighboursOf(machine, queue, '2026-12-10')).toEqual({ previous: machine.previousMeter, next: machine.nextMeter });
  });
});

describe('the bounds, said', () => {
  it('come from shared’s limits — a bound changed there changes the words', () => {
    jest.isolateModules(() => {
      jest.doMock('@chantia/shared', () => {
        const actual = jest.requireActual('@chantia/shared');
        return { ...actual, EQUIPMENT_LOG_LIMITS: { ...actual.EQUIPMENT_LOG_LIMITS, hoursPerDay: 23, fuelMax: 3000, noteMax: 150, daysBack: 5 } };
      });
      const { limitsSaid: said } = jest.requireActual<typeof import('./entry')>('./entry');
      expect(said()).toEqual({ hours: 23, fuel: formatQuantity(3000), note: 150, days: 5 });
    });
  });

  it.each([
    ['fr', fr],
    ['ar', ar],
  ])('are never written in figures in the %s texts that say them', (_locale, messages) => {
    // Examples of what to type (« 7,25 », « 4512,5 ») are not bounds: left out.
    const { hoursInvalid: _hours, meterInvalid: _meter, ...problems } = messages.equipmentDay.problems;
    const texts = [...Object.values(problems), ...Object.values(messages.equipmentDay.dropped)].join('\n');
    for (const bound of [EQUIPMENT_LOG_LIMITS.hoursPerDay, EQUIPMENT_LOG_LIMITS.fuelMax, EQUIPMENT_LOG_LIMITS.noteMax, EQUIPMENT_LOG_LIMITS.daysBack]) {
      expect(texts).not.toMatch(new RegExp(`(^|\\D)${bound}(\\D|$)`));
    }
    expect(texts).toMatch(/\{hours\}/);
    expect(texts).toMatch(/\{fuel\}/);
    expect(texts).toMatch(/\{note\}/);
    expect(texts).toMatch(/\{days\}/);
  });
});

describe('the words of each refusal (docs/30 §11.2)', () => {
  it.each([
    ['fr', fr],
    ['ar', ar],
  ])('every code the API may send, the sum of the fuel sources included, has its words in %s', (_locale, messages) => {
    const said = messages.equipmentDay.errors as Record<string, string>;
    expect(REFUSALS.filter((refusal) => typeof said[refusal] !== 'string' || said[refusal]!.length === 0)).toEqual([]);
    expect(REFUSALS).toContain('fuelOverDay');
  });
});

