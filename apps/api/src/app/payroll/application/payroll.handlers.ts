import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IPayrollMonth, IPayStatement, isMonth, monthBounds, monthOf } from '@chantia/shared';
import { payrollLines, statementLines } from '../domain/payroll-month';
import { InvalidPayrollMonthException, NoPayStatementException } from '../domain/payroll.exceptions';
import { PAYROLL_PORT, PayrollPort } from '../domain/payroll.port';

/** The month's bounds, once it is a month begun on the site's clock (Africa/Tunis). */
function boundsOf(month: string, now: Date): { first: string; last: string } {
  if (!isMonth(month) || month > monthOf(now)) {
    throw new InvalidPayrollMonthException();
  }
  return monthBounds(month);
}

export class GetPayrollMonthQuery {
  constructor(
    public readonly month: string,
    public readonly now: Date = new Date(),
  ) {}
}

/** The month's pay of the company, worker by worker, all worksites (docs/21). Not closed: closing comes later. */
@QueryHandler(GetPayrollMonthQuery)
export class GetPayrollMonthHandler implements IQueryHandler<GetPayrollMonthQuery> {
  constructor(@Inject(PAYROLL_PORT) private readonly payroll: PayrollPort) {}

  async execute({ month, now }: GetPayrollMonthQuery): Promise<IPayrollMonth> {
    const { first, last } = boundsOf(month, now);
    const [days, unassignedAdvances] = await Promise.all([this.payroll.presentDays(first, last), this.payroll.unassignedAdvances(first, last)]);
    return { month, closedAt: null, closedByLabel: null, lines: payrollLines(days), unassignedAdvances };
  }
}

export class GetPayStatementQuery {
  constructor(
    public readonly month: string,
    public readonly workerId: string,
    public readonly now: Date = new Date(),
  ) {}
}

/** A worker's month, line by line (docs/21). 404 for a worker with no day in it, or of another company. */
@QueryHandler(GetPayStatementQuery)
export class GetPayStatementHandler implements IQueryHandler<GetPayStatementQuery> {
  constructor(@Inject(PAYROLL_PORT) private readonly payroll: PayrollPort) {}

  async execute({ month, workerId, now }: GetPayStatementQuery): Promise<IPayStatement> {
    const { first, last } = boundsOf(month, now);
    const days = await this.payroll.presentDays(first, last, workerId);
    if (days.length === 0) {
      throw new NoPayStatementException();
    }
    const [line] = payrollLines(days);
    return {
      workerId,
      workerName: days[0]!.workerName,
      month,
      closedAt: null,
      lines: statementLines(days),
      lumpSums: [],
      advances: [],
      reimbursements: [],
      regularizations: [],
      carriedOwed: line!.carriedOwed,
      gross: line!.gross,
      net: line!.net,
      owedNext: line!.owedNext,
    };
  }
}

export const PAYROLL_HANDLERS = [GetPayrollMonthHandler, GetPayStatementHandler];
