import { DatedSalary, dayCost, IPayrollLine, IPayStatementLine, monthDays, monthlyPay, netPay, PayBasis, PayMode, SalaryChangeRule, salaryUntil } from '@chantia/shared';
import type { AdvanceGiven, CarriedOwed, FrozenMonth, LumpSumDue, MonthlyPayroll, MonthlyWorker, PayrollDayRow, RegularizationDue } from './payroll.port';

/** The month a pay is worked out for, and what pays by the month in it. */
export interface MonthlyContext {
  /** `YYYY-MM`. */
  month: string;
  rule: SalaryChangeRule;
  payroll: MonthlyPayroll;
}

/**
 * A worker's gross for the month (docs/21): their validated days at the rate
 * frozen on each — and for a worker paid by the month, the salary less what
 * the month withholds (`monthlyPay`). Each day is paid once: by the salary
 * when the file pays by the month that day, at its frozen rate otherwise.
 * `null` for a worker paid by the month with no salary in force that month.
 */
export function grossOf(days: readonly PayrollDayRow[], month: string, rule: SalaryChangeRule, worker?: MonthlyWorker): { gross: number; untypedAbsences: number } | null {
  if (!worker) {
    return { gross: monthDays(days).gross, untypedAbsences: 0 };
  }
  const pay = monthlyPay(month, worker.history, rule, worker.days, worker.endsOn);
  const salaryAt = salaryUntil(worker.history, worker.endsOn);
  const otherWays = days.filter((day) => day.present && day.validated && salaryAt(day.date) === 0).reduce((total, day) => total + dayCost(day), 0);
  if (pay.salary === 0 && otherWays === 0 && days.length === 0) {
    return null;
  }
  return { gross: pay.base + otherWays, untypedAbsences: pay.untypedAbsences };
}

/** The dates not validated of a worker paid by the month: present, or absent on a day the salary pays. */
function unvalidatedDates(days: readonly PayrollDayRow[], worker: MonthlyWorker): Set<string> {
  const salaryAt = salaryUntil(worker.history, worker.endsOn);
  return new Set([...days.filter((day) => day.present && !day.validated).map((day) => day.date), ...worker.pendingAbsences.filter((date) => salaryAt(date) > 0)]);
}

/**
 * The month's pay worked out from the days and the lump sums (docs/21), with
 * the rules of `shared/pay`. Always at the rate frozen on each day, never at
 * the file's.
 *
 * The advances given in the month come off the net (step C): one larger than
 * it leaves `owedNext`, never a net below zero — and a worker given one, with
 * no day in the month, has a line all the same.
 *
 * What a worker still owed when the month before closed comes off too
 * (`carriedOwed`, step D1) — and gives them a line, whatever else.
 *
 * What corrects the closed months before is added (`regularization`, step
 * D2) — and gives a line too, a worker deleted since included.
 *
 * What is not here yet, at 0 until the step that brings it: the
 * reimbursements of a worker (step E).
 */
export function payrollLines(
  rows: readonly PayrollDayRow[],
  lumps: readonly LumpSumDue[] = [],
  given: readonly AdvanceGiven[] = [],
  carried: readonly CarriedOwed[] = [],
  corrections: readonly RegularizationDue[] = [],
  monthly: MonthlyContext = { month: '', rule: SalaryChangeRule.PRORATA, payroll: { workers: [], removedByPresence: [] } },
): IPayrollLine[] {
  const paidByMonth = new Map(monthly.payroll.workers.map((worker) => [worker.workerId, worker]));
  const removed = new Map<string, Set<string>>();
  for (const { workerId, date } of monthly.payroll.removedByPresence) {
    removed.set(workerId, (removed.get(workerId) ?? new Set()).add(date));
  }
  const workers = new Map<string, { name: string; days: PayrollDayRow[]; lumps: LumpSumDue[]; advances: number; carriedOwed: number; regularization: number }>();
  const of = (workerId: string, name: string) => {
    const worker = workers.get(workerId) ?? { name, days: [], lumps: [], advances: 0, carriedOwed: 0, regularization: 0 };
    workers.set(workerId, worker);
    return worker;
  };
  for (const row of rows) {
    of(row.workerId, row.workerName).days.push(row);
  }
  for (const lump of lumps) {
    of(lump.workerId, lump.workerName).lumps.push(lump);
  }
  for (const advance of given) {
    of(advance.workerId, advance.workerName).advances += advance.amount;
  }
  for (const owed of carried) {
    of(owed.workerId, owed.workerName).carriedOwed += owed.amount;
  }
  for (const correction of corrections) {
    of(correction.workerId, correction.workerName).regularization += correction.amount;
  }
  // Paid by the month: a line whether on the roll call or not, once a salary is in force in it.
  for (const worker of monthly.payroll.workers) {
    if (grossOf([], monthly.month, monthly.rule, worker) !== null) {
      of(worker.workerId, worker.workerName);
    }
  }
  const lines = [...workers.entries()].map(([workerId, { name, days, lumps: due, advances, carriedOwed, regularization }]): IPayrollLine => {
    const worked = monthDays(days);
    const monthlyWorker = paidByMonth.get(workerId);
    const { gross, untypedAbsences } = grossOf(days, monthly.month, monthly.rule, monthlyWorker) ?? { gross: worked.gross, untypedAbsences: 0 };
    const lumpSums = due.reduce((total, lump) => total + (lump.amount ?? 0), 0);
    // Pending: a task by the lump sum worked on and not done yet — or done, and nothing says what it pays.
    const pending = new Set([
      ...days.filter((day) => day.present && day.payMode === PayMode.TASK && day.taskId !== null && !day.taskCompleted).map((day) => day.taskId!),
      ...due.filter((lump) => lump.amount === null).map((lump) => lump.taskId),
    ]);
    const pay = netPay({ gross, lumpSums, reimbursements: 0, advances, carriedOwed, regularization });
    return {
      workerId,
      workerName: name,
      presentDays: worked.presentDays,
      hours: worked.hours,
      extraHours: worked.extraHours,
      gross,
      lumpSums,
      reimbursements: 0,
      advances,
      carriedOwed,
      regularization,
      net: pay.net,
      owedNext: pay.owedNext,
      unvalidatedDays: monthlyWorker ? unvalidatedDates(days, monthlyWorker).size : worked.unvalidatedDays,
      unratedDays: worked.unratedDays,
      pendingLumpSumTasks: pending.size,
      payBasis: monthlyWorker ? PayBasis.MONTH : (days[0]?.payBasis ?? null),
      untypedAbsences,
      absencesRemovedByPresence: removed.get(workerId)?.size ?? 0,
    };
  });
  return lines.sort((a, b) => a.workerName.localeCompare(b.workerName) || a.workerId.localeCompare(b.workerId));
}

/**
 * A worker's days line by line: one per worksite, task, way, rate and
 * validation. A line's days are dates; its amount, the days at their frozen
 * rate — in the gross only once validated.
 */
export function statementLines(rows: readonly PayrollDayRow[]): IPayStatementLine[] {
  const groups = new Map<string, { line: IPayStatementLine; dates: Set<string> }>();
  for (const row of rows.filter((day) => day.present)) {
    const key = [row.worksiteId, row.taskId ?? '', row.payMode ?? '', row.rate ?? '', row.validated].join('|');
    const group = groups.get(key) ?? {
      line: {
        worksiteId: row.worksiteId,
        worksiteName: row.worksiteName,
        taskId: row.taskId,
        taskLabel: row.taskLabel,
        payMode: row.payMode,
        rate: row.rate,
        validated: row.validated,
        days: 0,
        hours: 0,
        amount: 0,
      },
      dates: new Set<string>(),
    };
    group.dates.add(row.date);
    group.line.hours += row.hours;
    group.line.amount += dayCost(row);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map(({ line, dates }) => ({ ...line, days: dates.size }))
    .sort(
      (a, b) =>
        a.worksiteName.localeCompare(b.worksiteName) ||
        a.worksiteId.localeCompare(b.worksiteId) ||
        (a.taskLabel ?? '').localeCompare(b.taskLabel ?? '') ||
        Number(b.validated) - Number(a.validated),
    );
}

/** The lump sums a statement lists: those with an amount, by the day they fell due. */
export function statementLumpSums(lumps: readonly LumpSumDue[]) {
  return lumps
    .filter((lump): lump is LumpSumDue & { amount: number } => lump.amount !== null)
    .sort((a, b) => a.completedOn.localeCompare(b.completedOn) || a.taskId.localeCompare(b.taskId))
    .map((lump) => ({ taskId: lump.taskId, taskLabel: lump.taskLabel, worksiteName: lump.worksiteName, validatedOn: lump.completedOn, amount: lump.amount }));
}

/** `YYYY-MM` → the month before it. */
export function monthBefore(month: string): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return number === 1 ? `${year - 1}-12` : `${year}-${String(number - 1).padStart(2, '0')}`;
}

/** `YYYY-MM` → the month after it. */
export function monthAfter(month: string): string {
  const [year, number] = month.split('-').map(Number) as [number, number];
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, '0')}`;
}

/** What a closed month's lines leave owed to the next one. */
export function carriedFrom(lines: readonly IPayrollLine[]): CarriedOwed[] {
  return lines.filter((line) => line.owedNext > 0).map((line) => ({ workerId: line.workerId, workerName: line.workerName, amount: line.owedNext }));
}

/** Whether a worker's month worked out again still comes to what was frozen: the totals that are paid. */
export function sameTotals(frozen: IPayrollLine, now: IPayrollLine): boolean {
  return (['gross', 'lumpSums', 'reimbursements', 'advances', 'carriedOwed', 'regularization', 'net', 'owedNext'] as const).every((field) => frozen[field] === now[field]);
}

/**
 * What a month paid of its own: its days, its lump sums, its reimbursements,
 * less its advances. Never what it carried or corrected: derived, counting
 * them would pay one difference twice.
 */
export function monthBase(line: Pick<IPayrollLine, 'gross' | 'lumpSums' | 'reimbursements' | 'advances'>): number {
  return line.gross + line.lumpSums + line.reimbursements - line.advances;
}

/**
 * What corrects the closed months, worker by worker (docs/21, step D2): for
 * each, its base worked out now — its days and advances as they are now, its
 * lump sums as frozen, never others — less the base frozen, less what later
 * months settled of it already. Always against all that is frozen: nothing
 * lost, nothing paid twice — a day validated as a month closed included.
 *
 * `days` and `given`: those of every closed month, as they are now.
 */
export function regularizationsDue(closed: readonly FrozenMonth[], days: readonly PayrollDayRow[], given: readonly AdvanceGiven[], monthly: MonthlyPayroll = { workers: [], removedByPresence: [] }): RegularizationDue[] {
  const key = (workerId: string, month: string) => `${workerId}|${month}`;
  const settled = new Map<string, number>();
  for (const correction of closed.flatMap((month) => month.regularizations)) {
    const at = key(correction.workerId, correction.sourceMonth);
    settled.set(at, (settled.get(at) ?? 0) + correction.amount);
  }
  const due: RegularizationDue[] = [];
  for (const month of closed) {
    const workers = new Map<string, { name: string; frozen: number; days: PayrollDayRow[]; base: number }>();
    const of = (workerId: string, name: string) => {
      const worker = workers.get(workerId) ?? { name, frozen: 0, days: [], base: 0 };
      workers.set(workerId, worker);
      return worker;
    };
    for (const line of month.lines) {
      const worker = of(line.workerId, line.workerName);
      worker.frozen = monthBase(line);
      // Its lump sums as frozen, on both sides: a lump sum is paid as one, never as a correction.
      worker.base += line.lumpSums + line.reimbursements;
    }
    for (const row of days.filter((day) => day.date.startsWith(month.month))) {
      of(row.workerId, row.workerName).days.push(row);
    }
    for (const advance of given.filter((one) => one.date.startsWith(month.month))) {
      of(advance.workerId, advance.workerName).base -= advance.amount;
    }
    // Worked out by the month with the rule frozen with it: changing the rule since moves nothing.
    const paidByMonth = new Map(monthly.workers.map((worker) => [worker.workerId, worker]));
    for (const worker of monthly.workers) {
      if (grossOf([], month.month, month.salaryChangeRule, worker) !== null) {
        of(worker.workerId, worker.workerName);
      }
    }
    for (const [workerId, worker] of workers) {
      const gross = grossOf(worker.days, month.month, month.salaryChangeRule, paidByMonth.get(workerId))?.gross ?? monthDays(worker.days).gross;
      const amount = worker.base + gross - worker.frozen - (settled.get(key(workerId, month.month)) ?? 0);
      if (amount !== 0) {
        due.push({ workerId, workerName: worker.name, sourceMonth: month.month, amount });
      }
    }
  }
  return due;
}

/**
 * The salary the file pays from each change on, `0` from one to another way:
 * every stretch by the month is kept, so that a month is worked out with what
 * was in force in it. In the order given — the later of two on one day wins.
 */
export function salariesOf(history: readonly { payMode: PayMode; rate: number; effectiveFrom: string }[]): DatedSalary[] {
  return history.map(({ payMode, rate, effectiveFrom }) => ({ rate: payMode === PayMode.MONTH ? rate : 0, effectiveFrom }));
}

/** Whether the file pays by the month some day from `first` to `last`, the last day paid included. */
export function paidByMonthBetween({ history, endsOn }: Pick<MonthlyWorker, 'history' | 'endsOn'>, first: string, last: string): boolean {
  const salaryAt = salaryUntil(history, endsOn);
  return [first, ...history.map((line) => line.effectiveFrom)].some((date) => date >= first && date <= last && salaryAt(date) > 0);
}
