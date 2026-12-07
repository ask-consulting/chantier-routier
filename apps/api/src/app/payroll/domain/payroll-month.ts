import { dayCost, IPayrollLine, IPayStatementLine, monthDays, netPay, PayMode } from '@chantia/shared';
import type { LumpSumDue, PayrollDayRow } from './payroll.port';

/**
 * The month's pay worked out from the days and the lump sums (docs/21), with
 * the rules of `shared/pay`. Always at the rate frozen on each day, never at
 * the file's.
 *
 * What is not here yet, at 0 until the step that brings it: the advances and
 * the reimbursements of a worker (an expense has no worker yet), what was
 * carried from the month before and the regularizations (no month is closed
 * yet).
 */
export function payrollLines(rows: readonly PayrollDayRow[], lumps: readonly LumpSumDue[] = []): IPayrollLine[] {
  const workers = new Map<string, { name: string; days: PayrollDayRow[]; lumps: LumpSumDue[] }>();
  const of = (workerId: string, name: string) => {
    const worker = workers.get(workerId) ?? { name, days: [], lumps: [] };
    workers.set(workerId, worker);
    return worker;
  };
  for (const row of rows) {
    of(row.workerId, row.workerName).days.push(row);
  }
  for (const lump of lumps) {
    of(lump.workerId, lump.workerName).lumps.push(lump);
  }
  const lines = [...workers.entries()].map(([workerId, { name, days, lumps: due }]): IPayrollLine => {
    const worked = monthDays(days);
    const lumpSums = due.reduce((total, lump) => total + (lump.amount ?? 0), 0);
    // Pending: a task by the lump sum worked on and not done yet — or done, and nothing says what it pays.
    const pending = new Set([
      ...days.filter((day) => day.present && day.payMode === PayMode.TASK && day.taskId !== null && !day.taskCompleted).map((day) => day.taskId!),
      ...due.filter((lump) => lump.amount === null).map((lump) => lump.taskId),
    ]);
    const pay = netPay({ gross: worked.gross, lumpSums, reimbursements: 0, advances: 0, carriedOwed: 0, regularization: 0 });
    return {
      workerId,
      workerName: name,
      presentDays: worked.presentDays,
      hours: worked.hours,
      extraHours: worked.extraHours,
      gross: worked.gross,
      lumpSums,
      reimbursements: 0,
      advances: 0,
      carriedOwed: 0,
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
