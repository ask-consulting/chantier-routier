import { describe, expect, it } from 'vitest';
import type { IEquipmentLog, IEquipmentPeriodMachine } from '@chantia/shared';
import { logDays, logSummary, monthBounds } from './log-days';

const log = (date: string, over: Partial<IEquipmentLog> = {}): IEquipmentLog => ({
  id: date, worksiteId: 'ws-1', equipmentId: 'm-1', date, meterReading: null, runningHours: 8, breakdownHours: 0,
  tankLiters: null, stationLiters: null, note: null, byLabel: 'Sami G.', clockAdjusted: false, updatedAt: `${date}T18:00:00.000Z`, ...over,
});
const machine = (over: Partial<IEquipmentPeriodMachine>): IEquipmentPeriodMachine => ({
  equipmentId: 'm-1', designation: 'Niveleuse', fleetNumber: null, stays: [], previousMeter: null, logs: [], ...over,
});

describe('the month asked for', () => {
  it.each([['2026-12', '2026-12-31'], ['2026-02', '2026-02-28'], ['2028-02', '2028-02-29'], ['2026-04', '2026-04-30']])('%s ends on %s', (month, to) => {
    expect(monthBounds(month)).toEqual({ from: `${month}-01`, to });
  });
});

describe('the days of a machine', () => {
  it('says a day gone by without a log, never today, a day to come nor a day away', () => {
    const days = logDays(machine({ stays: [{ from: '2026-12-01', to: '2026-12-02' }, { from: '2026-12-05', to: '2026-12-20' }], logs: [log('2026-12-06'), log('2026-12-01')] }), '2026-12-07');
    expect(days.map(({ date, log: made }) => [date, made !== null])).toEqual([['2026-12-01', true], ['2026-12-02', false], ['2026-12-05', false], ['2026-12-06', true]]);
  });

  it('keeps a log made on a day no stay covers any more', () => {
    expect(logDays(machine({ logs: [log('2026-12-03')] }), '2026-12-07')).toHaveLength(1);
  });

  it('gives the meter’s gap where shared gives one, from the reading before the month', () => {
    const logs = [log('2026-12-01', { meterReading: 108.5 }), log('2026-12-03', { meterReading: 120 }), log('2026-12-04')];
    expect(logDays(machine({ logs, previousMeter: { reading: 100, on: '2026-11-30' } }), '2026-12-07').map((day) => day.gap)).toEqual([0.5, null, null]);
  });
});

describe('the sums of a machine', () => {
  it('adds what was noted, and leaves out what never was', () => {
    expect(logSummary([log('2026-12-01', { tankLiters: 100 }), log('2026-12-02', { tankLiters: 60, breakdownHours: 1.5 })])).toEqual({
      runningHours: 16, breakdownHours: 1.5, tankLiters: 160, stationLiters: null, litersPerHour: 10,
    });
  });

  it('is nothing at all without a log — not zero', () => {
    expect(logSummary([])).toEqual({ runningHours: null, breakdownHours: null, tankLiters: null, stationLiters: null, litersPerHour: null });
  });
});
