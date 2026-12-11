import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IPayrollClosable, IPayrollLine, IPayrollMonth, IPayStatement, isMonth, monthBounds, monthOf } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { ACCOUNT_NAMES, type AccountNames } from '@shared/accounts/account-names.port';
import { namedAuthor, UNNAMED_AUTHOR } from '@shared/accounts/named-author';
import { carriedFrom, monthAfter, monthBefore, payrollLines, regularizationsDue, sameTotals, statementLines, statementLumpSums } from '../domain/payroll-month';
import { InvalidPayrollMonthException, NoPayStatementException, PayrollAlreadyClosedException, PayrollNotReadyException } from '../domain/payroll.exceptions';
import { AdvanceGiven, FrozenMonth, LumpSumDue, LumpSumPaid, MonthlyPayroll, PAYROLL_PORT, PayrollDayRow, PayrollPort, RegularizationDue } from '../domain/payroll.port';

/** The month's bounds, once it is a month begun on the site's clock (Africa/Tunis). */
function boundsOf(month: string, now: Date): { first: string; last: string } {
  if (!isMonth(month) || month > monthOf(now)) {
    throw new InvalidPayrollMonthException();
  }
  return monthBounds(month);
}

/**
 * A month worked out from what is recorded now: its days, its advances, the
 * lump sums falling due in it and what the month before left owed, once it
 * is closed. Closed, its lump sums and its regularizations are those frozen.
 *
 * The first month open after the last closed (docs/21, D2) also pays what
 * corrects the closed months, and the lump sums falling due in one of them
 * and frozen in none — as lump sums, held once by their unique key.
 */
async function workOut(payroll: PayrollPort, month: string, now: Date, workerId?: string) {
  const { first, last } = boundsOf(month, now);
  const closed = await payroll.closedMonths(workerId);
  const frozen = closed.find((one) => one.month === month) ?? null;
  const before = closed.find((one) => one.month === monthBefore(month));
  const firstOpen = !frozen && closed.length > 0 && monthAfter(closed.at(-1)!.month) === month;
  // From the first month closed: nothing before it is ever paid again (D1).
  const from = firstOpen ? monthBounds(closed[0]!.month).first : first;
  const [days, due, given, past, monthly, currentRule] = await Promise.all([
    payroll.presentDays(first, last, workerId),
    frozen ? Promise.resolve([]) : payroll.lumpSumsDue(from, last, workerId),
    payroll.advancesGiven(first, last, workerId),
    firstOpen ? closedSince(payroll, from, monthBounds(closed.at(-1)!.month).last, workerId) : null,
    payroll.monthlyPayroll(first, last, workerId),
    frozen ? Promise.resolve(frozen.salaryChangeRule) : payroll.salaryChangeRule(),
  ]);
  // Closed, the month is worked out again with the rule frozen with it.
  const rule = frozen?.salaryChangeRule ?? currentRule;
  const corrections: RegularizationDue[] = frozen ? frozen.regularizations : past ? regularizationsDue(closed, past.days, past.given, past.monthly) : [];
  const lumps: LumpSumDue[] = frozen ? frozen.lumpSums : due;
  const lines = payrollLines(days, lumps, given, before ? carriedFrom(before.lines) : [], corrections, { month, rule, payroll: monthly });
  return { frozen, days, lumps, given, corrections, lines, rule };
}

/** The days and advances of the closed months, as they are now. */
async function closedSince(payroll: PayrollPort, first: string, last: string, workerId?: string): Promise<{ days: PayrollDayRow[]; given: AdvanceGiven[]; monthly: MonthlyPayroll }> {
  const [days, given, monthly] = await Promise.all([payroll.presentDays(first, last, workerId), payroll.advancesGiven(first, last, workerId), payroll.monthlyPayroll(first, last, workerId)]);
  return { days, given, monthly };
}

/** Why a month may not be closed now, the first reason met; the closing's 409 says the same. */
function closableOf(month: string, now: Date, frozen: FrozenMonth | null, lastClosed: string | null, lines: readonly IPayrollLine[]): IPayrollClosable {
  if (frozen) {
    return { ok: false, reason: 'alreadyClosed' };
  }
  if (month >= monthOf(now)) {
    return { ok: false, reason: 'notOver' };
  }
  if (lastClosed !== null && month < lastClosed) {
    return { ok: false, reason: 'beforeLastClosed' };
  }
  if (lastClosed !== null && monthAfter(lastClosed) !== month) {
    return { ok: false, reason: 'previousOpen' };
  }
  if (lines.some((line) => line.unvalidatedDays > 0 || line.unratedDays > 0)) {
    return { ok: false, reason: 'daysPending' };
  }
  return { ok: true };
}

export class GetPayrollMonthQuery {
  constructor(
    public readonly month: string,
    public readonly now: Date = new Date(),
  ) {}
}

/**
 * The month's pay of the company, worker by worker, all worksites (docs/21):
 * worked out while it is open; once closed, as it was frozen.
 */
@QueryHandler(GetPayrollMonthQuery)
export class GetPayrollMonthHandler implements IQueryHandler<GetPayrollMonthQuery> {
  constructor(
    @Inject(PAYROLL_PORT) private readonly payroll: PayrollPort,
    @Inject(ACCOUNT_NAMES) private readonly accounts: AccountNames,
  ) {}

  async execute({ month, now }: GetPayrollMonthQuery): Promise<IPayrollMonth> {
    const { first, last } = boundsOf(month, now);
    const [{ frozen, lines }, unassignedAdvances, lastClosed] = await Promise.all([
      workOut(this.payroll, month, now),
      this.payroll.unassignedAdvances(first, last),
      this.payroll.lastClosed(),
    ]);
    return {
      month,
      closedAt: frozen?.closedAt.toISOString() ?? null,
      closedByLabel: frozen ? await this.closerOf(frozen) : null,
      lines: frozen ? frozen.lines : lines,
      unassignedAdvances,
      closable: closableOf(month, now, frozen, lastClosed, lines),
    };
  }
  /**
   * Who closed it, named now — disabled since, still named; erased, null: the
   * month never kept the name (the retention note).
   */
  private async closerOf(frozen: FrozenMonth): Promise<string | null> {
    if (frozen.closedById === null) {
      return null;
    }
    const [account] = await this.accounts.names([frozen.closedById]);
    return account ? `${account.firstName} ${account.lastName}`.trim() || UNNAMED_AUTHOR : null;
  }
}

export class GetPayStatementQuery {
  constructor(
    public readonly month: string,
    public readonly workerId: string,
    public readonly now: Date = new Date(),
  ) {}
}

/**
 * A worker's month, line by line (docs/21). Closed, its totals are those
 * frozen, its detail worked out again — `recomputedDiffers` when the two no
 * longer agree. 404 for a worker with nothing in it, or of another company.
 */
@QueryHandler(GetPayStatementQuery)
export class GetPayStatementHandler implements IQueryHandler<GetPayStatementQuery> {
  constructor(@Inject(PAYROLL_PORT) private readonly payroll: PayrollPort) {}

  async execute({ month, workerId, now }: GetPayStatementQuery): Promise<IPayStatement> {
    const { frozen, days, lumps, given, corrections, lines } = await workOut(this.payroll, month, now, workerId);
    const [worked] = lines;
    const kept = frozen?.lines[0];
    const line = frozen ? kept : worked;
    if (!line && !worked) {
      throw new NoPayStatementException();
    }
    // Closed with nothing frozen for them, and something since: nothing paid that month, and it is said.
    const totals = line ?? { ...worked!, gross: 0, lumpSums: 0, reimbursements: 0, advances: 0, carriedOwed: 0, regularization: 0, net: 0, owedNext: 0 };
    return {
      workerId,
      workerName: totals.workerName,
      month,
      closedAt: frozen?.closedAt.toISOString() ?? null,
      lines: statementLines(days),
      lumpSums: statementLumpSums(lumps),
      advances: given.map(({ expenseId, date, amount, givenByLabel, worksiteName }) => ({ expenseId, date, amount, givenByLabel, worksiteName })),
      reimbursements: [],
      regularizations: corrections.map(({ sourceMonth, amount }) => ({ month: sourceMonth, amount })),
      carriedOwed: totals.carriedOwed,
      gross: totals.gross,
      net: totals.net,
      owedNext: totals.owedNext,
      recomputedDiffers: frozen !== null && !(kept && worked && sameTotals(kept, worked)) && !(kept === undefined && worked === undefined),
    };
  }
}

export class ClosePayrollMonthCommand {
  constructor(
    public readonly organizationId: string,
    public readonly month: string,
    public readonly userId: string,
    public readonly now: Date = new Date(),
  ) {}
}

/**
 * Closes a month (docs/21, steps D1 and D2): its lines, the lump sums paid in
 * it and what it paid to correct the closed months frozen, never opened again. Only a month over, after the last one closed,
 * with every day validated and rated.
 */
@CommandHandler(ClosePayrollMonthCommand)
export class ClosePayrollMonthHandler implements ICommandHandler<ClosePayrollMonthCommand> {
  constructor(
    @Inject(PAYROLL_PORT) private readonly payroll: PayrollPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ organizationId, month, userId, now }: ClosePayrollMonthCommand): Promise<IPayrollMonth> {
    // The last closed first, then the pay: months are never reopened, so the same last under the
    // lock means every closed month read since was already closed — the reading still holds.
    const lastClosed = await this.payroll.lastClosed();
    const { frozen, lumps, corrections, lines, rule } = await workOut(this.payroll, month, now);
    const closable = closableOf(month, now, frozen, lastClosed, lines);
    if (closable.reason === 'alreadyClosed') {
      throw new PayrollAlreadyClosedException();
    }
    if (!closable.ok) {
      throw new PayrollNotReadyException(NOT_READY[closable.reason as keyof typeof NOT_READY]);
    }
    // A lump sum waiting for its amount holds nothing: paid in the month of its date, once known.
    const lumpSums = lumps.filter((lump): lump is LumpSumPaid => lump.amount !== null);
    const outcome = await this.payroll.close(month, { organizationId, by: await namedAuthor(this.accounts, userId), at: now, seenLast: lastClosed, salaryChangeRule: rule, lines, lumpSums, regularizations: corrections });
    if (outcome === 'alreadyClosed') {
      throw new PayrollAlreadyClosedException();
    }
    if (outcome === 'outOfOrder') {
      throw new PayrollNotReadyException(NOT_READY.previousOpen);
    }
    if (outcome === 'changed') {
      throw new PayrollNotReadyException(NOT_READY.changed);
    }
    return new GetPayrollMonthHandler(this.payroll, this.names).execute(new GetPayrollMonthQuery(month, now));
  }
}

const NOT_READY = {
  notOver: 'This month is not over yet: days may still come',
  beforeLastClosed: 'A later month is closed already: a month before it is never closed after',
  previousOpen: 'The month before is still open: months close in order',
  daysPending: 'Days of this month are not validated, or at no rate',
  changed: 'Another month was closed meanwhile: read the month again before closing it',
} as const;

export const PAYROLL_HANDLERS = [GetPayrollMonthHandler, GetPayStatementHandler, ClosePayrollMonthHandler];
