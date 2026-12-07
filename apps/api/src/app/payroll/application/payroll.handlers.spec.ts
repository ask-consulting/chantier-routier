import { describe, expect, it, vi } from 'vitest';
import { PayMode } from '@chantia/shared';
import { InvalidPayrollMonthException, NoPayStatementException } from '../domain/payroll.exceptions';
import type { AdvanceGiven, LumpSumDue, PayrollDayRow, PayrollPort } from '../domain/payroll.port';
import { GetPayrollMonthHandler, GetPayrollMonthQuery, GetPayStatementHandler, GetPayStatementQuery } from './payroll.handlers';

const NOW = new Date('2026-12-07T10:00:00Z');

function aDay(over: Partial<PayrollDayRow> = {}): PayrollDayRow {
  return {
    workerId: 'w-zied',
    workerName: 'Zied',
    worksiteId: 's-rn7',
    worksiteName: 'RN7',
    taskId: 't-1',
    taskLabel: 'Terrassement',
    date: '2026-11-03',
    present: true,
    hours: 8,
    payMode: PayMode.DAY,
    rate: 40_000,
    validated: true,
    taskCompleted: false,
    ...over,
  };
}

function aLump(over: Partial<LumpSumDue> = {}): LumpSumDue {
  return { workerId: 'w-zied', workerName: 'Zied', taskId: 't-9', taskLabel: 'Bordures', worksiteName: 'RN7', completedOn: '2026-11-20', amount: 300_000, ...over };
}

function anAdvance(over: Partial<AdvanceGiven> = {}): AdvanceGiven {
  return { expenseId: 'e-1', workerId: 'w-zied', workerName: 'Zied', date: '2026-11-10', amount: 30_000, givenByLabel: 'Karim', ...over };
}

function aPort(days: PayrollDayRow[], unassigned = 0, lumps: LumpSumDue[] = [], given: AdvanceGiven[] = []) {
  return {
    advancesGiven: vi.fn(async (_first: string, _last: string, workerId?: string) => given.filter((advance) => !workerId || advance.workerId === workerId)),
    presentDays: vi.fn(async (_first: string, _last: string, workerId?: string) => days.filter((day) => !workerId || day.workerId === workerId)),
    lumpSumsDue: vi.fn(async (_first: string, _last: string, workerId?: string) => lumps.filter((lump) => !workerId || lump.workerId === workerId)),
    unassignedAdvances: vi.fn(async () => unassigned),
  } satisfies PayrollPort;
}

describe('the month’s pay', () => {
  it('reads the whole month, every worksite, and pays only the validated days at their frozen rate', async () => {
    const port = aPort(
      [
        aDay(),
        aDay({ date: '2026-11-04', worksiteId: 's-villa', worksiteName: 'Villa', payMode: PayMode.HOUR, rate: 5_000, hours: 10 }),
        aDay({ date: '2026-11-05', validated: false }),
        aDay({ date: '2026-11-06', payMode: PayMode.HOUR, rate: null }),
        aDay({ workerId: 'w-amel', workerName: 'Amel', payMode: PayMode.TASK, rate: 900_000, taskId: 't-9' }),
        aDay({ workerId: 'w-amel', workerName: 'Amel', date: '2026-11-04', payMode: PayMode.TASK, rate: 900_000, taskId: 't-9' }),
      ],
      120_000,
    );
    const month = await new GetPayrollMonthHandler(port).execute(new GetPayrollMonthQuery('2026-11', NOW));

    expect(port.presentDays).toHaveBeenCalledWith('2026-11-01', '2026-11-30');
    expect(month).toMatchObject({ month: '2026-11', closedAt: null, closedByLabel: null, unassignedAdvances: 120_000 });
    // By name: Amel first.
    expect(month.lines.map((line) => line.workerName)).toEqual(['Amel', 'Zied']);
    expect(month.lines[0]).toMatchObject({ presentDays: 2, gross: 0, net: 0, pendingLumpSumTasks: 1, unratedDays: 0 });
    // 40 000 for the day + 10 h × 5 000 by the hour; the day not validated and the day at no rate pay nothing.
    expect(month.lines[1]).toMatchObject({ presentDays: 3, hours: 26, extraHours: 2, gross: 90_000, net: 90_000, owedNext: 0, unvalidatedDays: 1, unratedDays: 1 });
  });

  it('gives an empty month when nobody was present', async () => {
    const month = await new GetPayrollMonthHandler(aPort([])).execute(new GetPayrollMonthQuery('2026-12', NOW));
    expect(month.lines).toEqual([]);
  });

  it.each(['2026-13', '26-11', 'rates', '2027-01', '2026-12-01'])('refuses %s: malformed, or not begun on the site’s clock', async (month) => {
    const port = aPort([aDay()]);
    await expect(new GetPayrollMonthHandler(port).execute(new GetPayrollMonthQuery(month, NOW))).rejects.toBeInstanceOf(InvalidPayrollMonthException);
    expect(port.presentDays).not.toHaveBeenCalled();
  });

  it('takes the month of the site’s clock: 31 December at 23:30 UTC is already January in Tunis', async () => {
    const month = await new GetPayrollMonthHandler(aPort([])).execute(new GetPayrollMonthQuery('2027-01', new Date('2026-12-31T23:30:00Z')));
    expect(month.month).toBe('2027-01');
  });
});

describe('the lump sums of tasks done (docs/21, question 3)', () => {
  it('pays each worker their own lump sum whole, a worker with no day in the month included', async () => {
    const port = aPort([aDay()], 0, [aLump(), aLump({ workerId: 'w-amel', workerName: 'Amel', amount: 250_000 })]);
    const month = await new GetPayrollMonthHandler(port).execute(new GetPayrollMonthQuery('2026-11', NOW));
    expect(month.lines.map((line) => [line.workerName, line.gross, line.lumpSums, line.net, line.presentDays])).toEqual([
      ['Amel', 0, 250_000, 250_000, 0],
      ['Zied', 40_000, 300_000, 340_000, 1],
    ]);
  });

  it('counts a task by the lump sum worked on and not done as pending — done, no longer; done with no rate known, pending still', async () => {
    const port = aPort(
      [
        aDay({ payMode: PayMode.TASK, rate: 300_000, taskId: 't-open' }),
        aDay({ date: '2026-11-04', payMode: PayMode.TASK, rate: 300_000, taskId: 't-done', taskCompleted: true }),
      ],
      0,
      [aLump({ taskId: 't-done' }), aLump({ taskId: 't-unknown', amount: null })],
    );
    const [line] = (await new GetPayrollMonthHandler(port).execute(new GetPayrollMonthQuery('2026-11', NOW))).lines;
    expect(line).toMatchObject({ lumpSums: 300_000, pendingLumpSumTasks: 2 });
  });

  it('lists the lump sums with an amount on the statement, by the day they fell due', async () => {
    const port = aPort([], 0, [aLump({ taskId: 't-b', completedOn: '2026-11-25' }), aLump({ taskId: 't-a', completedOn: '2026-11-02', amount: 10 }), aLump({ taskId: 't-x', amount: null })]);
    const statement = await new GetPayStatementHandler(port).execute(new GetPayStatementQuery('2026-11', 'w-zied', NOW));
    expect(statement.lumpSums).toEqual([
      { taskId: 't-a', taskLabel: 'Bordures', worksiteName: 'RN7', validatedOn: '2026-11-02', amount: 10 },
      { taskId: 't-b', taskLabel: 'Bordures', worksiteName: 'RN7', validatedOn: '2026-11-25', amount: 300_000 },
    ]);
    expect(statement).toMatchObject({ gross: 0, net: 300_010, lines: [] });
  });
});

describe('a worker’s statement', () => {
  it('lists the days by worksite, task, rate and validation, the gross from the validated ones only', async () => {
    const port = aPort([
      aDay(),
      aDay({ date: '2026-11-04' }),
      aDay({ date: '2026-11-05', validated: false }),
      aDay({ date: '2026-11-06', worksiteId: 's-villa', worksiteName: 'Villa', taskId: null, taskLabel: null, payMode: null, rate: null }),
      aDay({ workerId: 'w-amel', workerName: 'Amel' }),
    ]);
    const statement = await new GetPayStatementHandler(port).execute(new GetPayStatementQuery('2026-11', 'w-zied', NOW));

    expect(port.presentDays).toHaveBeenCalledWith('2026-11-01', '2026-11-30', 'w-zied');
    expect(statement).toMatchObject({ workerId: 'w-zied', workerName: 'Zied', month: '2026-11', closedAt: null, gross: 80_000, net: 80_000, owedNext: 0, carriedOwed: 0 });
    expect(statement.lines).toEqual([
      { worksiteId: 's-rn7', worksiteName: 'RN7', taskId: 't-1', taskLabel: 'Terrassement', payMode: PayMode.DAY, rate: 40_000, validated: true, days: 2, hours: 16, amount: 80_000 },
      { worksiteId: 's-rn7', worksiteName: 'RN7', taskId: 't-1', taskLabel: 'Terrassement', payMode: PayMode.DAY, rate: 40_000, validated: false, days: 1, hours: 8, amount: 40_000 },
      { worksiteId: 's-villa', worksiteName: 'Villa', taskId: null, taskLabel: null, payMode: null, rate: null, validated: true, days: 1, hours: 8, amount: 0 },
    ]);
    expect(statement).toMatchObject({ lumpSums: [], advances: [], reimbursements: [], regularizations: [] });
  });

  it('counts two lines on one date as one day', async () => {
    const statement = await new GetPayStatementHandler(aPort([aDay({ hours: 4 }), aDay({ hours: 4, worksiteId: 's-2', worksiteName: 'Villa' })])).execute(
      new GetPayStatementQuery('2026-11', 'w-zied', NOW),
    );
    expect(statement.gross).toBe(40_000);
    expect(statement.lines.map((line) => line.days)).toEqual([1, 1]);
  });

  it('answers 404 for a worker with no day in the month — or of another company, as nothing', async () => {
    await expect(new GetPayStatementHandler(aPort([aDay()])).execute(new GetPayStatementQuery('2026-11', 'w-nobody', NOW))).rejects.toBeInstanceOf(NoPayStatementException);
  });

  it('takes each worker’s advances off their net, the excess owed next month — and a worker with only an advance has a line', async () => {
    const port = aPort([aDay()], 0, [], [
      anAdvance(),
      anAdvance({ expenseId: 'e-2', date: '2026-11-20', amount: 50_000, givenByLabel: null }),
      anAdvance({ expenseId: 'e-3', workerId: 'w-nour', workerName: 'Nour', amount: 25_000 }),
    ]);
    const month = await new GetPayrollMonthHandler(port).execute(new GetPayrollMonthQuery('2026-11', NOW));
    expect(port.advancesGiven).toHaveBeenCalledWith('2026-11-01', '2026-11-30');
    expect(month.lines.map(({ workerName, gross, advances, net, owedNext }) => ({ workerName, gross, advances, net, owedNext }))).toEqual([
      // No day in the month: a line all the same, the advance owed next month.
      { workerName: 'Nour', gross: 0, advances: 25_000, net: 0, owedNext: 25_000 },
      // 40 000 earned, 80 000 given: never a net below zero.
      { workerName: 'Zied', gross: 40_000, advances: 80_000, net: 0, owedNext: 40_000 },
    ]);

    const statement = await new GetPayStatementHandler(port).execute(new GetPayStatementQuery('2026-11', 'w-nour', NOW));
    expect(statement).toMatchObject({ workerName: 'Nour', lines: [], gross: 0, net: 0, owedNext: 25_000 });
    expect(statement.advances).toEqual([{ expenseId: 'e-3', date: '2026-11-10', amount: 25_000, givenByLabel: 'Karim' }]);
    expect((await new GetPayStatementHandler(port).execute(new GetPayStatementQuery('2026-11', 'w-zied', NOW))).advances).toEqual([
      { expenseId: 'e-1', date: '2026-11-10', amount: 30_000, givenByLabel: 'Karim' },
      { expenseId: 'e-2', date: '2026-11-20', amount: 50_000, givenByLabel: null },
    ]);
  });

  it('refuses a month not begun', async () => {
    await expect(new GetPayStatementHandler(aPort([aDay()])).execute(new GetPayStatementQuery('2027-02', 'w-zied', NOW))).rejects.toBeInstanceOf(InvalidPayrollMonthException);
  });
});
