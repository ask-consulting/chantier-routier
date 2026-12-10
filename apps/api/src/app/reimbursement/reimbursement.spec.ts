import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { IAccessGrant, IReimbursement, Permission, REIMBURSEMENT_ERRORS } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  CancelReimbursementCommand,
  CancelReimbursementHandler,
  GetMyReimbursementsHandler,
  GetMyReimbursementsQuery,
  GetReimbursementBalanceHandler,
  GetReimbursementBalanceQuery,
  GetReimbursementBalancesHandler,
  RecordReimbursementCommand,
  RecordReimbursementHandler,
} from './application/reimbursement.handlers';
import { balanceOf, isCalendarDay, myExpenses, OwnPocketExpense, sameAsked } from './domain/reimbursement';
import type { ReimbursementPort } from './domain/reimbursement.port';
import { ReimbursementController } from './presentation/reimbursement.controller';

const expense = (id: string, spentOn: string, amount: number, userId: string | null = 'sami'): OwnPocketExpense => ({ id, userId, spentOn, label: null, amount, worksiteName: 'RN7' });
const paid = (amount: number, extra: Partial<IReimbursement> = {}): IReimbursement => ({
  id: `r-${amount}`,
  userId: 'sami',
  amount,
  paidOn: '2026-11-20',
  via: 'hand',
  byLabel: 'Chef',
  cancelledAt: null,
  cancelledByLabel: null,
  cancelReason: null,
  ...extra,
});

describe('a balance', () => {
  it('pays back the oldest first: owed since the first expense not covered, none when all is', () => {
    const two = [expense('b', '2026-11-10', 30), expense('a', '2026-11-04', 20)];
    expect(balanceOf(two, 0)).toEqual({ ownPocketTotal: 50, reimbursedTotal: 0, owed: 50, since: '2026-11-04' });
    expect(balanceOf(two, 20)).toMatchObject({ owed: 30, since: '2026-11-10' });
    expect(balanceOf(two, 50)).toMatchObject({ owed: 0, since: null });
    // An expense cancelled after it was paid back: below zero, shown as such.
    expect(balanceOf([], 10)).toEqual({ ownPocketTotal: 0, reimbursedTotal: 10, owed: -10, since: null });
  });

  it('reads a day of the calendar only, and compares what was asked under a key', () => {
    expect(['2026-11-30', '2026-02-30', '2026-1-01', 'x'].map(isCalendarDay)).toEqual([true, false, false, false]);
    const asked = { userId: 'sami', amount: 10, paidOn: '2026-11-20', via: 'hand' as const };
    expect(sameAsked(paid(10), asked)).toBe(true);
    expect(sameAsked(paid(10, { via: 'payroll' }), asked)).toBe(false);
  });
});

describe('the handlers', () => {
  const port = {
    ownPocket: vi.fn(async (userId?: string): Promise<OwnPocketExpense[]> =>
      [expense('a', '2026-11-04', 50), expense('c', '2026-10-01', 8, null), expense('d', '2026-11-05', 5, 'gone')].filter((one) => !userId || one.userId === userId),
    ),
    people: vi.fn(async (userId?: string) => [{ userId: 'sami', label: 'Sami' }, { userId: 'gone', label: '' }].filter((one) => !userId || one.userId === userId)),
    reimbursements: vi.fn(async (userId?: string) => [paid(20), paid(99, { cancelledAt: '2026-11-21T00:00:00.000Z' })].filter((one) => !userId || one.userId === userId)),
    record: vi.fn(),
    cancel: vi.fn(),
    mine: vi.fn(),
    monthAdvances: vi.fn(),
  } satisfies ReimbursementPort;
  const accounts = { activeNames: vi.fn(async (ids: readonly string[]) => (ids.includes('sami') ? [{ id: 'sami', firstName: 'Sami', lastName: 'T.' }] : [])) };
  const workers = { linkedWorkers: vi.fn(async (): Promise<{ id: string; workerId: string }[]> => []) };

  it('names everyone owed — their account’s name, or no name at all for an account gone without one', async () => {
    const read = await new GetReimbursementBalancesHandler(port, accounts, workers).execute();
    expect(read.unattributed).toBe(8);
    expect(read.balances.map((one) => [one.name, one.owed])).toEqual([
      ['Compte sans nom', 5],
      ['Sami T.', 30],
    ]);
    const detail = await new GetReimbursementBalanceHandler(port, accounts, workers).execute(new GetReimbursementBalanceQuery('sami'));
    expect(detail.reimbursements).toHaveLength(2);
    await expect(new GetReimbursementBalanceHandler(port, accounts, workers).execute(new GetReimbursementBalanceQuery('nobody'))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });

  it('says each refusal of a paying back by its code', async () => {
    const record = new RecordReimbursementHandler(port, accounts, workers);
    const asked = (data: object = {}) =>
      record.execute(new RecordReimbursementCommand('org', 'sami', { userId: 'sami', amount: 10, paidOn: '2026-11-20', via: 'hand', clientId: 'k', ...data }));
    const code = (work: Promise<unknown>) => work.catch((error: { fieldErrors: { code: string }[] }) => error.fieldErrors[0]!.code);
    expect(await code(asked({ paidOn: '2026-02-30' }))).toBe(REIMBURSEMENT_ERRORS.invalid);
    expect(await code(asked({ via: 'payroll' }))).toBe(REIMBURSEMENT_ERRORS.notAWorker);
    for (const [outcome, expected] of [
      ['overOwed', REIMBURSEMENT_ERRORS.overOwed],
      ['monthClosed', REIMBURSEMENT_ERRORS.monthClosed],
      ['clientIdTaken', REIMBURSEMENT_ERRORS.clientIdTaken],
    ] as const) {
      port.record.mockResolvedValueOnce(outcome);
      expect(await code(asked())).toBe(expected);
    }
    workers.linkedWorkers.mockResolvedValueOnce([{ id: 'sami', workerId: 'w' }]);
    port.record.mockResolvedValueOnce({ reimbursement: paid(10), replayed: false });
    await asked({ via: 'payroll' });
    expect(port.record).toHaveBeenLastCalledWith(expect.objectContaining({ workerId: 'w', by: { id: 'sami', label: 'Sami T.' } }));

    const cancel = new CancelReimbursementHandler(port, accounts);
    const cancelling = () => cancel.execute(new CancelReimbursementCommand('org', 'r', 'sami', { reason: 'double' }));
    port.cancel.mockResolvedValueOnce('unknown');
    await expect(cancelling()).rejects.toBeInstanceOf(ResourceNotFoundException);
    for (const [outcome, expected] of [
      ['alreadyCancelled', REIMBURSEMENT_ERRORS.alreadyCancelled],
      ['monthClosed', REIMBURSEMENT_ERRORS.monthClosed],
    ] as const) {
      port.cancel.mockResolvedValueOnce(outcome);
      expect(await code(cancelling())).toBe(expected);
    }
    port.cancel.mockResolvedValueOnce(paid(10));
    await expect(cancelling()).resolves.toMatchObject({ amount: 10 });
  });
});

describe('the routes', () => {
  const run = vi.fn(async () => ({ reimbursement: paid(10), replayed: true }));
  const controller = new ReimbursementController({ execute: run } as never, { execute: run } as never);
  const grant = (permissions: Permission[], allWorksites = true) => ({ accesses: [{ permissions, allWorksites, worksiteIds: allWorksites ? [] : ['w'] }] }) as unknown as IAccessGrant;

  it('asks the whole company, and answers 200 to a request sent again', async () => {
    const reply = { status: vi.fn() };
    await controller.record({} as never, 'org', 'me', grant([Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE]), reply as never);
    expect(reply.status).toHaveBeenCalledWith(200);
    expect(() => controller.balances(grant([Permission.PAYROLL_READ], false))).toThrow(ForbiddenException);
  });
});

describe('my own expenses, as I read them', () => {
  const LIMITS = { expensesDays: 90, expensesMax: 3 };

  it('lists every one not paid back — the one paid in part included — and those paid back of the last 90 days, oldest first', () => {
    const mine = [expense('old', '2026-01-10', 10), expense('recent', '2026-11-01', 10), expense('part', '2026-11-05', 10), expense('owed', '2026-11-06', 10)];
    // 25 paid back: the two oldest, and half of the third.
    const listed = myExpenses(mine, 25, '2026-12-10', LIMITS);
    expect(listed.expenses.map(({ id }) => id)).toEqual(['recent', 'part', 'owed']);
    expect(listed.truncated).toBe(false);
    // The 90th day back is in; the day before is not.
    expect(myExpenses([expense('edge', '2026-09-11', 10)], 10, '2026-12-10', LIMITS).expenses).toHaveLength(1);
    expect(myExpenses([expense('edge', '2026-09-10', 10)], 10, '2026-12-10', LIMITS).expenses).toHaveLength(0);
  });

  it('keeps the unpaid first when the list is cut, then the latest paid back — and says it was cut', () => {
    const mine = [expense('p1', '2026-11-01', 1), expense('p2', '2026-11-02', 1), expense('u1', '2026-11-03', 5), expense('u2', '2026-11-04', 5)];
    const listed = myExpenses(mine, 2, '2026-12-10', LIMITS);
    expect(listed.expenses.map(({ id }) => id)).toEqual(['p2', 'u1', 'u2']);
    expect(listed.truncated).toBe(true);
  });

  it('pays back one day’s expenses by id, as the balance does', () => {
    const sameDay = [expense('b', '2026-11-04', 10), expense('a', '2026-11-04', 10)];
    expect(myExpenses(sameDay, 10, '2026-12-10', { expensesDays: 0, expensesMax: 10 }).expenses.map(({ id }) => id)).toEqual(['b']);
  });
});

describe('what the company owes me', () => {
  const own = (over: Partial<Awaited<ReturnType<ReimbursementPort['mine']>>> = {}) => ({ expenses: [expense('a', '2026-11-04', 50)], reimbursedTotal: 20, latest: [paid(20), paid(99, { cancelledAt: '2026-11-21T00:00:00.000Z', cancelReason: 'erreur', cancelledByLabel: 'Chef' })], ...over });
  const handler = (linked: { id: string; workerId: string }[], read = own()) => {
    const port = { mine: vi.fn(async () => read), monthAdvances: vi.fn(async () => [{ date: '2026-12-02', amount: 30, worksiteName: 'RN7' }]) } as unknown as ReimbursementPort;
    return { port, run: new GetMyReimbursementsHandler(port, { linkedWorkers: vi.fn(async () => linked) }) };
  };

  it('reads my own by my account, and never says who paid back nor why it was cancelled', async () => {
    const { port, run } = handler([{ id: 'sami', workerId: 'w-1' }]);
    const read = await run.execute(new GetMyReimbursementsQuery('sami'));
    expect(port.mine).toHaveBeenCalledWith('sami', 50);
    expect(read).toMatchObject({ ownPocketTotal: 50, reimbursedTotal: 20, owed: 30, since: '2026-11-04', expensesTruncated: false });
    expect(read.expenses).toEqual([{ id: 'a', spentOn: '2026-11-04', label: null, amount: 50, worksiteName: 'RN7' }]);
    expect(read.reimbursements).toEqual([
      { id: 'r-20', amount: 20, paidOn: '2026-11-20', via: 'hand', cancelled: false },
      { id: 'r-99', amount: 99, paidOn: '2026-11-20', via: 'hand', cancelled: true },
    ]);
    expect(JSON.stringify(read)).not.toMatch(/Chef|erreur|byLabel|userId/);
    expect(read.advances).toEqual([{ date: '2026-12-02', amount: 30, worksiteName: 'RN7' }]);
    expect(vi.mocked(port.monthAdvances).mock.calls[0]![0]).toBe('w-1');
  });

  it('answers zeros and no advances to an account linked to no worker, never a 404', async () => {
    const { port, run } = handler([], own({ expenses: [], reimbursedTotal: 0, latest: [] }));
    expect(await run.execute(new GetMyReimbursementsQuery('nadia'))).toEqual({
      ownPocketTotal: 0, reimbursedTotal: 0, owed: 0, since: null, expenses: [], expensesTruncated: false, reimbursements: [], advances: null,
    });
    expect(port.monthAdvances).not.toHaveBeenCalled();
  });
});
