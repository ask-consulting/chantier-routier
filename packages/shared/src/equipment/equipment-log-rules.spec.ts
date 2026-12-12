import { describe, expect, it } from 'vitest';
import { EQUIPMENT_LOG_ERRORS as E } from '../interfaces/equipment-log.interface';
import {
  daysFromTo,
  equipmentLogCorrectionProblems,
  equipmentLogProblems,
  fuelSourcesWithin,
  fuelWithin,
  hoursWithinDay,
  litersPerHour,
  logChangeNeedsReason,
  logChangeReasonProblem,
  meterGaps,
  meterWithin,
  siteDayOf,
} from './equipment-log-rules';

// 10 December 2026, 23:30 in Tunis (UTC+1): still the 10th there, already late.
const now = new Date('2026-12-10T22:30:00Z');

describe('hours within a day (docs/30 §3)', () => {
  it.each([
    [7, 1],
    [24, 0],
    [0, 24],
    [7.25, 0.75],
    [0, 0],
  ])('%p h running and %p h broken fit', (running, broken) => {
    expect(hoursWithinDay(running, broken)).toBeNull();
  });

  it('running plus broken above 24 h: hoursOverDay, on runningHours', () => {
    expect(hoursWithinDay(20, 4.25)).toEqual({ field: 'runningHours', code: E.hoursOverDay });
  });

  it.each([
    [-1, 0, 'runningHours'],
    [7.1, 0, 'runningHours'],
    [24.25, 0, 'runningHours'],
    [Number.NaN, 0, 'runningHours'],
    [0, 0.3, 'breakdownHours'],
    [0, -0.25, 'breakdownHours'],
  ])('%p and %p: not by quarters from zero, on %s', (running, broken, field) => {
    expect(hoursWithinDay(running, broken)).toEqual({ field, code: E.hoursInvalid });
  });
});

describe('the hour meter never goes back, nor jumps', () => {
  const previous = { reading: 4505.5, on: '2026-12-09' };
  const next = { reading: 4520, on: '2026-12-12' };

  it('no meter: no bound', () => {
    expect(meterWithin(null, '2026-12-10', previous, next)).toBeNull();
  });

  it('between its two neighbours, and within 24 h a day of each: fits — the bounds themselves included', () => {
    expect(meterWithin(4512, '2026-12-10', previous, next)).toBeNull();
    expect(meterWithin(4505.5, '2026-12-10', previous, null)).toBeNull();
    expect(meterWithin(4529.5, '2026-12-10', previous, null)).toBeNull();
    expect(meterWithin(4520, '2026-12-10', null, next)).toBeNull();
  });

  it('below the previous reading: meterBackwards, saying which and when', () => {
    expect(meterWithin(4505.4, '2026-12-10', previous, next)).toEqual({
      field: 'meterReading',
      code: E.meterBackwards,
      params: { previous: 4505.5, on: '2026-12-09' },
    });
  });

  it('above the next reading — a past day logged after the following one: meterBackwards', () => {
    expect(meterWithin(4520.1, '2026-12-10', previous, next)).toEqual({ field: 'meterReading', code: E.meterBackwards, params: { next: 4520, on: '2026-12-12' } });
  });

  it('more than 24 h a day after the previous: meterJump — a typing slip, 45 120 for 4 512', () => {
    expect(meterWithin(4529.6, '2026-12-10', previous, null)).toEqual({ field: 'meterReading', code: E.meterJump, params: { previous: 4505.5, on: '2026-12-09' } });
    expect(meterWithin(45120, '2026-12-10', previous, null)?.code).toBe(E.meterJump);
  });

  it('compared in tenths, not floats: 8.2 then 32.2 a day later is 24 h exactly — both ways', () => {
    expect(32.2 - 8.2).toBeGreaterThan(24);
    expect(meterWithin(32.2, '2026-12-10', { reading: 8.2, on: '2026-12-09' }, null)).toBeNull();
    expect(meterWithin(8.2, '2026-12-09', null, { reading: 32.2, on: '2026-12-10' })).toBeNull();
    expect(meterWithin(32.3, '2026-12-10', { reading: 8.2, on: '2026-12-09' }, null)?.code).toBe(E.meterJump);
  });

  it('the jump counted from the days between: three days, 72 h', () => {
    const earlier = { reading: 4400, on: '2026-12-07' };
    expect(meterWithin(4472, '2026-12-10', earlier, null)).toBeNull();
    expect(meterWithin(4472.1, '2026-12-10', earlier, null)?.code).toBe(E.meterJump);
  });

  it('more than 24 h a day before the next: meterJump too, the other way', () => {
    // From the 10th to the 12th: 48 h at most.
    expect(meterWithin(4471.9, '2026-12-10', null, next)).toEqual({ field: 'meterReading', code: E.meterJump, params: { next: 4520, on: '2026-12-12' } });
    expect(meterWithin(4472, '2026-12-10', null, next)).toBeNull();
  });

  it.each([-1, 4512.25, 1_000_000.1, Number.POSITIVE_INFINITY])('%p: meterInvalid', (reading) => {
    expect(meterWithin(reading, '2026-12-10', null, null)).toEqual({ field: 'meterReading', code: E.meterInvalid });
  });

  it('one decimal is read as typed, not as a float stores it', () => {
    expect(meterWithin(4512.3, '2026-12-10', null, null)).toBeNull();
    expect(meterWithin(0.1 + 0.2, '2026-12-10', null, null)).toBeNull();
  });
});

describe('fuel, each fill with its source', () => {
  it.each([null, 0, 120, 120.5, 2000])('%p L fits, from either source', (liters) => {
    expect(fuelWithin(liters, 'tankLiters')).toBeNull();
    expect(fuelWithin(liters, 'stationLiters')).toBeNull();
  });
  it.each([-0.1, 2000.1, 12.25, Number.NaN])('%p L: fuelOutOfRange, on its own field', (liters) => {
    expect(fuelWithin(liters, 'tankLiters')).toEqual({ field: 'tankLiters', code: E.fuelOutOfRange });
    expect(fuelSourcesWithin(null, liters)).toEqual({ field: 'stationLiters', code: E.fuelOutOfRange });
  });
  it('takes both sources together up to the largest tank — 1200.1 + 799.9 is 2000 exactly', () => {
    expect(fuelSourcesWithin(1200.1, 799.9)).toBeNull();
    expect(fuelSourcesWithin(null, null)).toBeNull();
    expect(fuelSourcesWithin(2000, null)).toBeNull();
  });
  it('refuses both together above it: fuelOverDay, on stationLiters, with the most', () => {
    expect(fuelSourcesWithin(1200.1, 800)).toEqual({ field: 'stationLiters', code: E.fuelOverDay, params: { max: 2000 } });
  });
  it('says a source out of its bounds before the sum', () => {
    expect(fuelSourcesWithin(2500, 100)).toEqual({ field: 'tankLiters', code: E.fuelOutOfRange });
  });
});

describe("the day, on Tunis's clock", () => {
  it('today, and the seven days before', () => {
    expect(siteDayOf('2026-12-10', now)).toEqual({ ok: true, date: '2026-12-10', clockAdjusted: false });
    expect(siteDayOf('2026-12-03', now)).toEqual({ ok: true, date: '2026-12-03', clockAdjusted: false });
  });

  it('eight days back: dayTooOld', () => {
    expect(siteDayOf('2026-12-02', now)).toEqual({ ok: false, problem: { field: 'date', code: E.dayTooOld } });
  });

  it("one day ahead — a phone's clock past midnight: brought back to today, and said", () => {
    expect(siteDayOf('2026-12-11', now)).toEqual({ ok: true, date: '2026-12-10', clockAdjusted: true });
  });

  it('two days ahead: dayInFuture', () => {
    expect(siteDayOf('2026-12-12', now)).toEqual({ ok: false, problem: { field: 'date', code: E.dayInFuture } });
  });

  it.each(['2026-02-30', '2026-12-32', '2026-13-01', 'demain', '2026-12-1'])('%p is no day: dayInvalid, never carried over', (day) => {
    expect(siteDayOf(day, now)).toEqual({ ok: false, problem: { field: 'date', code: E.dayInvalid } });
  });

  it("Tunis's day, not UTC's: at 23:30 UTC on the 10th it is already the 11th in Tunis", () => {
    const pastMidnight = new Date('2026-12-10T23:30:00Z');
    expect(siteDayOf('2026-12-11', pastMidnight)).toEqual({ ok: true, date: '2026-12-11', clockAdjusted: false });
    expect(siteDayOf('2026-12-03', pastMidnight).ok).toBe(false);
  });

  it('counts days across a month', () => {
    expect(daysFromTo('2026-11-30', '2026-12-02')).toBe(2);
  });
});

describe('every bound at once', () => {
  const fine = { date: '2026-12-10', meterReading: 4512, runningHours: 7, breakdownHours: 1, tankLiters: 100, stationLiters: 20, note: 'flexible changé' };
  const neighbours = { previous: { reading: 4505.5, on: '2026-12-09' }, next: null };

  it('a good evening: nothing to say', () => {
    expect(equipmentLogProblems(fine, now, neighbours)).toEqual([]);
  });

  it('each wrong field said, the day first', () => {
    const problems = equipmentLogProblems(
      { date: '2026-12-01', meterReading: 4500, runningHours: 20, breakdownHours: 5, tankLiters: 3000, stationLiters: null, note: 'x'.repeat(201) },
      now,
      neighbours,
    );
    expect(problems.map((p) => p.code)).toEqual([E.dayTooOld, E.meterBackwards, E.hoursOverDay, E.fuelOutOfRange, E.noteTooLong]);
  });

  it('a note of 200 characters fits', () => {
    expect(equipmentLogProblems({ ...fine, note: 'x'.repeat(200) }, now, neighbours)).toEqual([]);
  });

  it("a day brought back: the meter is bounded against today's neighbours", () => {
    // The 11th brought back to the 10th: one day after the 9th, 24 h at most.
    expect(equipmentLogProblems({ ...fine, date: '2026-12-11', meterReading: 4553 }, now, neighbours).map((p) => p.code)).toEqual([E.meterJump]);
  });
});

describe('correcting or deleting a log (docs/30 §3)', () => {
  it('says why past the days a creation takes, on Tunis’s day', () => {
    expect(logChangeNeedsReason('2026-12-10', now)).toBe(false);
    expect(logChangeNeedsReason('2026-12-03', now)).toBe(false);
    expect(logChangeNeedsReason('2026-12-02', now)).toBe(true);
    // 00:30 in Tunis, still the 10th in UTC: one day more has gone.
    expect(logChangeNeedsReason('2026-12-03', new Date('2026-12-10T23:30:00Z'))).toBe(true);
  });

  it.each([undefined, null, '', '   ', '…'])('%j says nothing: required on an old log, taken on a recent one', (reason) => {
    expect(logChangeReasonProblem('2026-12-02', reason, now)).toEqual({ field: 'reason', code: E.reasonRequired });
    expect(logChangeReasonProblem('2026-12-03', reason, now)).toBeNull();
  });

  it('bounds a reason on any log, its ends trimmed', () => {
    for (const date of ['2026-12-02', '2026-12-10']) {
      expect(logChangeReasonProblem(date, ` ${'x'.repeat(500)} `, now)).toBeNull();
      expect(logChangeReasonProblem(date, 'x'.repeat(501), now)).toEqual({ field: 'reason', code: E.reasonTooLong, params: { max: 500 } });
    }
  });

  it('takes an old log a creation refuses, its other bounds kept', () => {
    const old = { date: '2026-11-02', meterReading: 4500, runningHours: 8, breakdownHours: 0, tankLiters: null, stationLiters: null, note: null };
    const alone = { previous: null, next: null };
    expect(equipmentLogProblems(old, now, alone)).toEqual([{ field: 'date', code: E.dayTooOld }]);
    expect(equipmentLogCorrectionProblems(old, 'Compteur mal lu', now, alone)).toEqual([]);
    const wrong = { ...old, runningHours: 25, tankLiters: -1, note: 'x'.repeat(201) };
    expect(equipmentLogCorrectionProblems(wrong, null, now, { previous: { reading: 4600, on: '2026-11-01' }, next: null }).map(({ field, code }) => [field, code])).toEqual([
      ['meterReading', E.meterBackwards],
      ['runningHours', E.hoursInvalid],
      ['tankLiters', E.fuelOutOfRange],
      ['note', E.noteTooLong],
      ['reason', E.reasonRequired],
    ]);
  });
});

describe('litres an hour', () => {
  const log = (runningHours: number, tankLiters: number | null, stationLiters: number | null = null) => ({ runningHours, tankLiters, stationLiters });

  it('puts both sources over the hours run, to one decimal', () => {
    expect(litersPerHour([log(8, 100.1), log(7.5, null, 49.9), log(0, null)])).toBe(9.7);
    expect(litersPerHour([log(8, 0)])).toBe(0);
  });

  it('is null with no hour run, or no fill noted', () => {
    expect(litersPerHour([])).toBeNull();
    expect(litersPerHour([log(0, 50)])).toBeNull();
    expect(litersPerHour([log(8, null)])).toBeNull();
  });
});

describe('the meter against the hours logged', () => {
  const log = (date: string, meterReading: number | null, runningHours: number) => ({ date, meterReading, runningHours });

  it('compares two readings with the hours of every day between them, its own included', () => {
    const logs = [log('2026-12-01', 108.2, 8), log('2026-12-02', null, 6.25), log('2026-12-03', 122.5, 8)];
    expect([...meterGaps(logs, { reading: 100, on: '2026-11-30' })]).toEqual([
      ['2026-12-01', 0.2],
      ['2026-12-03', 0.05],
    ]);
    // In any order, and below zero when it ran less than logged.
    expect(meterGaps([log('2026-12-02', 105, 8), log('2026-12-01', 100, 8)], null).get('2026-12-02')).toBe(-3);
  });

  it('is null over a day without a log, and with no reading before', () => {
    const logs = [log('2026-12-01', 100, 8), log('2026-12-03', 116, 8), log('2026-12-04', 124, 8)];
    expect([...meterGaps(logs, null)]).toEqual([
      ['2026-12-01', null],
      ['2026-12-03', null],
      ['2026-12-04', 0],
    ]);
    // The reading before the period counts the day before only: older, days between are not here.
    expect(meterGaps(logs, { reading: 92, on: '2026-11-30' }).get('2026-12-01')).toBe(0);
    expect(meterGaps(logs, { reading: 92, on: '2026-11-29' }).get('2026-12-01')).toBeNull();
  });
});
