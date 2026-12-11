import { describe, expect, it, vi } from 'vitest';
import { PayMode, SalaryChangeRule } from '@chantia/shared';
import { InvalidPayrollMonthException, NoPayStatementException } from '../domain/payroll.exceptions';
import type { AdvanceGiven, ClosingOutcome, FrozenMonth, LumpSumDue, MonthlyPayroll, PayrollDayRow, PayrollPort } from '../domain/payroll.port';
import { ClosePayrollMonthCommand, ClosePayrollMonthHandler, GetPayrollMonthHandler, GetPayrollMonthQuery, GetPayStatementHandler, GetPayStatementQuery } from './payroll.handlers';
import { PayrollAlreadyClosedException, PayrollNotReadyException } from '../domain/payroll.exceptions';
import type { AccountDirectory } from '@shared/accounts/account-directory.port';
import type { AccountNames } from '@shared/accounts/account-names.port';

const NOW = new Date('2026-12-07T10:00:00Z');

/** The company's accounts, disabled ones included: u-1 is Salma Admin, u-blank has no name, any other is erased. */
const names: AccountNames = {
  names: async (ids) =>
    ids.flatMap((id) => (id === 'u-1' ? [{ id, firstName: 'Salma', lastName: 'Admin' }] : id === 'u-blank' ? [{ id, firstName: '', lastName: '' }] : [])),
};

function aDay(over: Partial<PayrollDayRow> = {}): PayrollDayRow {
  return {
    workerId: 'w-zied',
    workerName: 'Zied',
    payBasis: null,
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
  return { expenseId: 'e-1', workerId: 'w-zied', workerName: 'Zied', date: '2026-11-10', amount: 30_000, givenByLabel: 'Karim', worksiteName: 'RN7', ...over };
}

function aPort(days: PayrollDayRow[], unassigned = 0, lumps: LumpSumDue[] = [], given: AdvanceGiven[] = [], frozen: Record<string, FrozenMonth> = {}, monthly: MonthlyPayroll = { workers: [], removedByPresence: [] }, rule = SalaryChangeRule.PRORATA) {
  return {
    closedMonths: vi.fn(async (workerId?: string): Promise<FrozenMonth[]> => {
      const mine = <T extends { workerId: string }>(rows: T[]) => rows.filter((row) => !workerId || row.workerId === workerId);
      return Object.entries(frozen)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, found]) => ({ ...found, month, lines: mine(found.lines), lumpSums: mine(found.lumpSums), regularizations: mine(found.regularizations) }));
    }),
    lastClosed: vi.fn(async () => Object.keys(frozen).sort().at(-1) ?? null),
    close: vi.fn(async (..._args: unknown[]): Promise<ClosingOutcome> => 'closed'),
    advancesGiven: vi.fn(async (first: string, last: string, workerId?: string) =>
      given.filter((advance) => (!workerId || advance.workerId === workerId) && advance.date >= first && advance.date <= last),
    ),
    presentDays: vi.fn(async (first: string, last: string, workerId?: string) => days.filter((day) => (!workerId || day.workerId === workerId) && day.date >= first && day.date <= last)),
    lumpSumsDue: vi.fn(async (_first: string, _last: string, workerId?: string) => lumps.filter((lump) => !workerId || lump.workerId === workerId)),
    unassignedAdvances: vi.fn(async () => unassigned),
    monthlyPayroll: vi.fn(async (_first: string, _last: string, workerId?: string) => ({
      workers: monthly.workers.filter((worker) => !workerId || worker.workerId === workerId),
      removedByPresence: monthly.removedByPresence.filter((one) => !workerId || one.workerId === workerId),
    })),
    salaryChangeRule: vi.fn(async () => rule),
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
    const month = await new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery('2026-11', NOW));

    expect(port.presentDays).toHaveBeenCalledWith('2026-11-01', '2026-11-30', undefined);
    expect(month).toMatchObject({ month: '2026-11', closedAt: null, closedByLabel: null, unassignedAdvances: 120_000 });
    // By name: Amel first.
    expect(month.lines.map((line) => line.workerName)).toEqual(['Amel', 'Zied']);
    expect(month.lines[0]).toMatchObject({ presentDays: 2, gross: 0, net: 0, pendingLumpSumTasks: 1, unratedDays: 0 });
    // 40 000 for the day + 10 h × 5 000 by the hour; the day not validated and the day at no rate pay nothing.
    expect(month.lines[1]).toMatchObject({ presentDays: 3, hours: 26, extraHours: 2, gross: 90_000, net: 90_000, owedNext: 0, unvalidatedDays: 1, unratedDays: 1 });
  });

  it('gives an empty month when nobody was present', async () => {
    const month = await new GetPayrollMonthHandler(aPort([]), names).execute(new GetPayrollMonthQuery('2026-12', NOW));
    expect(month.lines).toEqual([]);
  });

  it.each(['2026-13', '26-11', 'rates', '2027-01', '2026-12-01'])('refuses %s: malformed, or not begun on the site’s clock', async (month) => {
    const port = aPort([aDay()]);
    await expect(new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery(month, NOW))).rejects.toBeInstanceOf(InvalidPayrollMonthException);
    expect(port.presentDays).not.toHaveBeenCalled();
  });

  it('takes the month of the site’s clock: 31 December at 23:30 UTC is already January in Tunis', async () => {
    const month = await new GetPayrollMonthHandler(aPort([]), names).execute(new GetPayrollMonthQuery('2027-01', new Date('2026-12-31T23:30:00Z')));
    expect(month.month).toBe('2027-01');
  });
});

describe('the lump sums of tasks done (docs/21, question 3)', () => {
  it('pays each worker their own lump sum whole, a worker with no day in the month included', async () => {
    const port = aPort([aDay()], 0, [aLump(), aLump({ workerId: 'w-amel', workerName: 'Amel', amount: 250_000 })]);
    const month = await new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery('2026-11', NOW));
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
    const [line] = (await new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery('2026-11', NOW))).lines;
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
      anAdvance({ expenseId: 'e-2', date: '2026-11-20', amount: 50_000, givenByLabel: null, worksiteName: 'RN7' }),
      anAdvance({ expenseId: 'e-3', workerId: 'w-nour', workerName: 'Nour', amount: 25_000 }),
    ]);
    const month = await new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery('2026-11', NOW));
    expect(port.advancesGiven).toHaveBeenCalledWith('2026-11-01', '2026-11-30', undefined);
    expect(month.lines.map(({ workerName, gross, advances, net, owedNext }) => ({ workerName, gross, advances, net, owedNext }))).toEqual([
      // No day in the month: a line all the same, the advance owed next month.
      { workerName: 'Nour', gross: 0, advances: 25_000, net: 0, owedNext: 25_000 },
      // 40 000 earned, 80 000 given: never a net below zero.
      { workerName: 'Zied', gross: 40_000, advances: 80_000, net: 0, owedNext: 40_000 },
    ]);

    const statement = await new GetPayStatementHandler(port).execute(new GetPayStatementQuery('2026-11', 'w-nour', NOW));
    expect(statement).toMatchObject({ workerName: 'Nour', lines: [], gross: 0, net: 0, owedNext: 25_000 });
    expect(statement.advances).toEqual([{ expenseId: 'e-3', date: '2026-11-10', amount: 25_000, givenByLabel: 'Karim', worksiteName: 'RN7' }]);
    expect((await new GetPayStatementHandler(port).execute(new GetPayStatementQuery('2026-11', 'w-zied', NOW))).advances).toEqual([
      { expenseId: 'e-1', date: '2026-11-10', amount: 30_000, givenByLabel: 'Karim', worksiteName: 'RN7' },
      { expenseId: 'e-2', date: '2026-11-20', amount: 50_000, givenByLabel: null, worksiteName: 'RN7' },
    ]);
  });

  it('refuses a month not begun', async () => {
    await expect(new GetPayStatementHandler(aPort([aDay()])).execute(new GetPayStatementQuery('2027-02', 'w-zied', NOW))).rejects.toBeInstanceOf(InvalidPayrollMonthException);
  });
});

describe('closing a month', () => {
  const accounts = { activeNames: vi.fn(async (ids: string[]) => ids.map((id) => ({ id, firstName: 'Salma', lastName: 'Admin' }))) } as unknown as AccountDirectory;
  const close = (port: PayrollPort, month = '2026-11') => new ClosePayrollMonthHandler(port, accounts, names).execute(new ClosePayrollMonthCommand('org-1', month, 'u-1', NOW));
  const frozenLine = (over: Partial<FrozenMonth['lines'][number]> = {}) => ({
    workerId: 'w-zied', workerName: 'Zied', presentDays: 1, hours: 8, extraHours: 0, gross: 40_000, lumpSums: 0, reimbursements: 0, advances: 0,
    carriedOwed: 0, regularization: 0, net: 40_000, owedNext: 0, unvalidatedDays: 0, unratedDays: 0, pendingLumpSumTasks: 0, ...over,
  });
  const closedOn = (lines: FrozenMonth['lines'], lumpSums: FrozenMonth['lumpSums'] = [], regularizations: FrozenMonth['regularizations'] = []): FrozenMonth => ({
    month: '',
    closedAt: new Date('2026-12-02T08:00:00Z'),
    closedById: 'u-1',
    salaryChangeRule: SalaryChangeRule.PRORATA,
    lines,
    lumpSums,
    regularizations,
  });

  it('freezes the lines and the lump sums with an amount — one waiting holds nothing — named by who closed it', async () => {
    const port = aPort([aDay()], 0, [aLump(), aLump({ taskId: 't-10', amount: null })]);
    await close(port);
    expect(port.close).toHaveBeenCalledWith('2026-11', expect.objectContaining({ organizationId: 'org-1', by: { id: 'u-1', label: 'Salma Admin' }, at: NOW, seenLast: null }));
    const [, closing] = port.close.mock.calls[0] as [string, { lines: { workerId: string; gross: number; lumpSums: number }[]; lumpSums: { taskId: string }[] }];
    expect(closing.lines).toEqual([expect.objectContaining({ workerId: 'w-zied', gross: 40_000, lumpSums: 300_000 })]);
    expect(closing.lumpSums.map((lump) => lump.taskId)).toEqual(['t-9']);
  });

  it('refuses the month not over, a day not validated or at no rate, a gap after the last closed — 409 notReady; closed already, 409 alreadyClosed', async () => {
    await expect(close(aPort([aDay()]), '2026-12')).rejects.toBeInstanceOf(PayrollNotReadyException);
    await expect(close(aPort([aDay({ validated: false })]))).rejects.toBeInstanceOf(PayrollNotReadyException);
    await expect(close(aPort([aDay({ rate: null })]))).rejects.toBeInstanceOf(PayrollNotReadyException);
    await expect(close(aPort([aDay()], 0, [], [], { '2026-09': closedOn([]) }))).rejects.toBeInstanceOf(PayrollNotReadyException);
    await expect(close(aPort([aDay()], 0, [], [], { '2026-11': closedOn([]) }))).rejects.toBeInstanceOf(PayrollAlreadyClosedException);
    // Caught under the lock — another closing first: the same answers.
    const raced = aPort([aDay()]);
    raced.close.mockResolvedValueOnce('alreadyClosed').mockResolvedValueOnce('outOfOrder').mockResolvedValueOnce('changed');
    await expect(close(raced)).rejects.toBeInstanceOf(PayrollAlreadyClosedException);
    await expect(close(raced)).rejects.toBeInstanceOf(PayrollNotReadyException);
    await expect(close(raced)).rejects.toBeInstanceOf(PayrollNotReadyException);
  });

  it('says on the month whether it may be closed, and why not', async () => {
    const reason = async (port: PayrollPort, month = '2026-11') => (await new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery(month, NOW))).closable;
    expect(await reason(aPort([aDay()]))).toEqual({ ok: true });
    expect(await reason(aPort([aDay()], 0, [], [], { '2026-10': closedOn([]) }))).toEqual({ ok: true });
    expect(await reason(aPort([aDay()]), '2026-12')).toEqual({ ok: false, reason: 'notOver' });
    expect(await reason(aPort([aDay()], 0, [], [], { '2026-09': closedOn([]) }))).toEqual({ ok: false, reason: 'previousOpen' });
    expect(await reason(aPort([aDay()], 0, [], [], { '2026-12': closedOn([]) }))).toEqual({ ok: false, reason: 'beforeLastClosed' });
    expect(await reason(aPort([aDay({ validated: false })]))).toEqual({ ok: false, reason: 'daysPending' });
    expect(await reason(aPort([aDay()], 0, [], [], { '2026-11': closedOn([frozenLine()]) }))).toEqual({ ok: false, reason: 'alreadyClosed' });
  });

  it('carries what the month before left owed off this month’s net — a line for it, whatever else', async () => {
    // October as frozen: advances larger than nothing worked, still so now — nothing to correct.
    const given = [anAdvance({ date: '2026-10-10', amount: 15_000 }), anAdvance({ expenseId: 'e-2', workerId: 'w-nour', workerName: 'Nour', date: '2026-10-12', amount: 5_000 })];
    const port = aPort([aDay()], 0, [], given, { '2026-10': closedOn([frozenLine({ gross: 0, advances: 15_000, net: 0, owedNext: 15_000 }), frozenLine({ workerId: 'w-nour', workerName: 'Nour', gross: 0, advances: 5_000, net: 0, owedNext: 5_000 })]) });
    const month = await new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery('2026-11', NOW));
    expect(month.lines.map(({ workerName, carriedOwed, net, owedNext }) => ({ workerName, carriedOwed, net, owedNext }))).toEqual([
      { workerName: 'Nour', carriedOwed: 5_000, net: 0, owedNext: 5_000 },
      { workerName: 'Zied', carriedOwed: 15_000, net: 25_000, owedNext: 0 },
    ]);
  });

  it('names who closed it when the month is read — an erased account, or one set to NULL, is named by no one', async () => {
    const closedBy = async (closedById: string | null) => {
      const port = aPort([aDay()], 0, [], [], { '2026-11': { ...closedOn([frozenLine()]), closedById } });
      return (await new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery('2026-11', NOW))).closedByLabel;
    };
    expect(await closedBy('u-1')).toBe('Salma Admin');
    expect(await closedBy('u-gone')).toBeNull();
    expect(await closedBy(null)).toBeNull();
    expect(await closedBy('u-blank')).toBe('Compte sans nom');
  });

  it('reads a closed month as frozen; its statement keeps the frozen totals, and says when the detail no longer comes to them', async () => {
    const frozen = { '2026-11': closedOn([frozenLine()], [{ ...aLump(), amount: 300_000 }]) };
    // A day validated since the closing — now worth more than what was frozen.
    const port = aPort([aDay(), aDay({ date: '2026-11-04' })], 0, [], [], frozen);
    const month = await new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery('2026-11', NOW));
    expect(month).toMatchObject({ closedAt: '2026-12-02T08:00:00.000Z', closedByLabel: 'Salma Admin', lines: [expect.objectContaining({ gross: 40_000, net: 40_000 })] });
    const statement = await new GetPayStatementHandler(port).execute(new GetPayStatementQuery('2026-11', 'w-zied', NOW));
    expect(statement).toMatchObject({ closedAt: '2026-12-02T08:00:00.000Z', gross: 40_000, net: 40_000, recomputedDiffers: true });
    expect(statement.lumpSums).toEqual([expect.objectContaining({ taskId: 't-9', amount: 300_000 })]);
    expect(statement.lines.reduce((days, line) => days + line.days, 0)).toBe(2);

    const still = aPort([aDay()], 0, [], [], { '2026-11': closedOn([frozenLine({ gross: 40_000, lumpSums: 300_000, net: 340_000 })], [{ ...aLump(), amount: 300_000 }]) });
    expect((await new GetPayStatementHandler(still).execute(new GetPayStatementQuery('2026-11', 'w-zied', NOW))).recomputedDiffers).toBe(false);
    expect((await new GetPayStatementHandler(aPort([aDay()])).execute(new GetPayStatementQuery('2026-11', 'w-zied', NOW))).recomputedDiffers).toBe(false);
  });
});

describe('the first month open after a closed one (D2)', () => {
  const frozenOctober = (): FrozenMonth => ({
    month: '2026-10',
    closedAt: new Date('2026-11-02T08:00:00Z'),
    closedById: 'u-1',
    salaryChangeRule: SalaryChangeRule.PRORATA,
    lines: [{ workerId: 'w-zied', workerName: 'Zied', presentDays: 1, hours: 8, extraHours: 0, gross: 40_000, lumpSums: 0, reimbursements: 0, advances: 0, carriedOwed: 0, regularization: 0, net: 40_000, owedNext: 0, unvalidatedDays: 0, unratedDays: 0, pendingLumpSumTasks: 0 }],
    lumpSums: [],
    regularizations: [],
  });

  it('pays what a closed month comes to now, reads the lump sums due since the first one closed, and freezes both when it closes', async () => {
    // A day of October validated after it closed.
    const port = aPort([aDay({ date: '2026-10-05' }), aDay({ date: '2026-10-06' })], 0, [aLump({ completedOn: '2026-10-30' })], [], { '2026-10': frozenOctober() });
    const month = await new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery('2026-11', NOW));
    expect(month.lines).toEqual([expect.objectContaining({ gross: 0, lumpSums: 300_000, regularization: 40_000, net: 340_000 })]);
    expect(port.lumpSumsDue).toHaveBeenCalledWith('2026-10-01', '2026-11-30', undefined);
    const statement = await new GetPayStatementHandler(port).execute(new GetPayStatementQuery('2026-11', 'w-zied', NOW));
    expect(statement.regularizations).toEqual([{ month: '2026-10', amount: 40_000 }]);

    const accounts = { activeNames: vi.fn(async (ids: string[]) => ids.map((id) => ({ id, firstName: 'Salma', lastName: 'Admin' }))) } as unknown as AccountDirectory;
    await new ClosePayrollMonthHandler(port, accounts, names).execute(new ClosePayrollMonthCommand('o', '2026-11', 'u-1', NOW));
    expect(port.close).toHaveBeenCalledWith('2026-11', expect.objectContaining({ regularizations: [{ workerId: 'w-zied', workerName: 'Zied', sourceMonth: '2026-10', amount: 40_000 }] }));
  });

  it('pays no correction on an open month further on, and keeps a closed month’s own as frozen', async () => {
    const october = { ...frozenOctober(), regularizations: [{ workerId: 'w-zied', workerName: 'Zied', sourceMonth: '2026-09', amount: -1_000 }] };
    october.lines[0]!.regularization = -1_000;
    october.lines[0]!.net = 39_000;
    const port = aPort([aDay({ date: '2026-10-05' }), aDay({ date: '2026-10-06' })], 0, [], [], { '2026-10': october });
    expect((await new GetPayrollMonthHandler(port, names).execute(new GetPayrollMonthQuery('2026-12', NOW))).lines).toEqual([]);
    port.lumpSumsDue.mockClear();
    // Closed: its lump sums are those frozen, none read again.
    const statement = await new GetPayStatementHandler(port).execute(new GetPayStatementQuery('2026-10', 'w-zied', NOW));
    expect(statement).toMatchObject({ regularizations: [{ month: '2026-09', amount: -1_000 }], net: 39_000 });
    expect(port.lumpSumsDue).not.toHaveBeenCalled();
  });
});
