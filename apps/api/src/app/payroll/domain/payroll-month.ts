import { dayCost, IPayrollLine, IPayStatementLine, monthDays, netPay, PayMode } from '@chantia/shared';
import type { AdvanceGiven, CarriedOwed, LumpSumDue, PayrollDayRow } from './payroll.port';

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
 * What is not here yet, at 0 until the step that brings it: the
 * reimbursements of a worker and the regularizations (step D2).
 */
export function payrollLines(
  rows: readonly PayrollDayRow[],
  lumps: readonly LumpSumDue[] = [],
  given: readonly AdvanceGiven[] = [],
  carried: readonly CarriedOwed[] = [],
): IPayrollLine[] {
  const workers = new Map<string, { name: string; days: PayrollDayRow[]; lumps: LumpSumDue[]; advances: number; carriedOwed: number }>();
  const of = (workerId: string, name: string) => {
    const worker = workers.get(workerId) ?? { name, days: [], lumps: [], advances: 0, carriedOwed: 0 };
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
  const lines = [...workers.entries()].map(([workerId, { name, days, lumps: due, advances, carriedOwed }]): IPayrollLine => {
    const worked = monthDays(days);
    const lumpSums = due.reduce((total, lump) => total + (lump.amount ?? 0), 0);
    // Pending: a task by the lump sum worked on and not done yet — or done, and nothing says what it pays.
    const pending = new Set([
      ...days.filter((day) => day.present && day.payMode === PayMode.TASK && day.taskId !== null && !day.taskCompleted).map((day) => day.taskId!),
      ...due.filter((lump) => lump.amount === null).map((lump) => lump.taskId),
    ]);
    const pay = netPay({ gross: worked.gross, lumpSums, reimbursements: 0, advances, carriedOwed, regularization: 0 });
    return {
      workerId,
      workerName: name,
      presentDays: worked.presentDays,
      hours: worked.hours,
      extraHours: worked.extraHours,
      gross: worked.gross,
      lumpSums,
      reimbursements: 0,
      advances,
      carriedOwed,
      regularization: 0,
      net: pay.net,
      owedNext: pay.owedNext,
      unvalidatedDays: worked.unvalidatedDays,
      unratedDays: worked.unratedDays,
      pendingLumpSumTasks: pending.size,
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
