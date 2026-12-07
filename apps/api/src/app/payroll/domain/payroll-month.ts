import { dayCost, IPayrollLine, IPayStatementLine, monthDays, netPay, PayMode } from '@chantia/shared';
import type { PayrollDayRow } from './payroll.port';

/**
 * The month's pay worked out from the days (docs/21), with the rules of
 * `shared/pay`. Always at the rate frozen on each day, never at the file's.
 *
 * What is not here yet, at 0 until the step that brings it: the lump sums of
 * tasks validated (a task has no validation date yet), the advances and the
 * reimbursements of a worker (an expense has no worker yet), what was carried
 * from the month before and the regularizations (no month is closed yet).
 * Every day by the task is a lump sum still pending, counted as such.
 */
export function payrollLines(rows: readonly PayrollDayRow[]): IPayrollLine[] {
  const byWorker = new Map<string, PayrollDayRow[]>();
  for (const row of rows) {
    byWorker.set(row.workerId, [...(byWorker.get(row.workerId) ?? []), row]);
  }
  const lines = [...byWorker.values()].map((days): IPayrollLine => {
    const worked = monthDays(days);
    const pendingTasks = new Set(days.filter((day) => day.present && day.payMode === PayMode.TASK && day.taskId !== null).map((day) => day.taskId));
    const pay = netPay({ gross: worked.gross, lumpSums: 0, reimbursements: 0, advances: 0, carriedOwed: 0, regularization: 0 });
    return {
      workerId: days[0]!.workerId,
      workerName: days[0]!.workerName,
      presentDays: worked.presentDays,
      hours: worked.hours,
      extraHours: worked.extraHours,
      gross: worked.gross,
      lumpSums: 0,
      reimbursements: 0,
      advances: 0,
      carriedOwed: 0,
      regularization: 0,
      net: pay.net,
      owedNext: pay.owedNext,
      unvalidatedDays: worked.unvalidatedDays,
      unratedDays: worked.unratedDays,
      pendingLumpSumTasks: pendingTasks.size,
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
