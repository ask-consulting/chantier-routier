import type { PayMode } from '../enums/plan.enums';

/** The month's pay and a worker's statement (docs/21). Amounts in millimes; days `YYYY-MM-DD`, months `YYYY-MM`. */

/** A line of the month's pay: one worker, all worksites. `payroll:read`. */
export interface IPayrollLine {
  workerId: string;
  workerName: string;
  presentDays: number;
  hours: number;
  extraHours: number;
  gross: number;
  lumpSums: number;
  reimbursements: number;
  advances: number;
  carriedOwed: number;
  regularization: number;
  net: number;
  owedNext: number;
  /** What keeps the month from being right — counts: days not validated, days at no rate, tasks by the lump sum not validated. */
  unvalidatedDays: number;
  unratedDays: number;
  pendingLumpSumTasks: number;
}

/** The month's pay of the company. `payroll:read`; closing it, `payroll:manage`. */
export interface IPayrollMonth {
  /** `YYYY-MM`. */
  month: string;
  closedAt: string | null;
  closedByLabel: string | null;
  lines: IPayrollLine[];
  /** Advances of the month entered with no worker — the old ones (docs/21): out of the pay, said, and led to the expenses. */
  unassignedAdvances: number;
}

/** One line of a statement: a worker's days on a task of a worksite, at one way and rate. */
export interface IPayStatementLine {
  worksiteId: string;
  worksiteName: string;
  taskId: string | null;
  taskLabel: string | null;
  payMode: PayMode;
  /** Null for days at no rate: counted 0, never an invented one. */
  rate: number | null;
  days: number;
  hours: number;
  amount: number;
}

/** A worker's month, line by line. Not a legal payslip until the accountant has said what it holds (docs/21). */
export interface IPayStatement {
  workerId: string;
  workerName: string;
  month: string;
  closedAt: string | null;
  lines: IPayStatementLine[];
  lumpSums: { taskId: string; taskLabel: string; worksiteName: string; validatedOn: string; amount: number }[];
  advances: { expenseId: string; date: string; amount: number; givenByLabel: string | null }[];
  reimbursements: { expenseId: string; date: string; amount: number }[];
  regularizations: { month: string; amount: number }[];
  carriedOwed: number;
  gross: number;
  net: number;
  owedNext: number;
}
