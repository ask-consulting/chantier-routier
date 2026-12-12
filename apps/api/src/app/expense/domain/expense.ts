import { EXPENSE_DAYS_AHEAD_MAX, ExpensePaidFrom, ExpenseType, ICreateExpense, isExpenseAmount, saysSomething } from '@chantia/shared';
import { ExpenseSubcontractMismatchException, InvalidExpenseException } from './expense.exceptions';

/** One refusal for any worker an advance may not go to here: it says nothing of who exists. */
export const WORKER_REFUSED = 'Not a worker of this worksite';
/** One refusal for any machine an expense may not pay: unknown, another company's, not on this worksite that day, or on another kind. */
export const EQUIPMENT_REFUSED = 'Not a machine this expense may pay';

/** The kinds that may pay a machine (docs/30 §12.4) — the base's own CHECK. */
const PAYS_A_MACHINE = new Set<string>([ExpenseType.FUEL, ExpenseType.REPAIR]);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TYPES = new Set<string>(Object.values(ExpenseType));
const PAID_FROM = new Set<string>(Object.values(ExpensePaidFrom));

/**
 * An expense about to be recorded on a worksite. Its rules live here: an
 * amount above zero, in whole millimes; a real day, a day of slack ahead at
 * most; a known kind and a known source of money; a worker on an advance
 * only, a machine on fuel or a repair only. The task, the receipt, the worker
 * and the machine are checked against the
 * worksite by the handler, which reads them.
 */
export class NewExpense {
  private constructor(
    public readonly id: string,
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly type: ExpenseType,
    public readonly amount: number,
    public readonly spentOn: string,
    public readonly label: string | null,
    public readonly supplier: string | null,
    public readonly paidFrom: ExpensePaidFrom,
    public readonly taskId: string | null,
    public readonly receiptFileId: string | null,
    public readonly workerId: string | null,
    public readonly subcontractId: string | null,
    public readonly equipmentId: string | null,
    public readonly clientId: string | null,
    public readonly recordedById: string,
    public readonly recordedByLabel: string,
  ) {}

  /** The latest day an expense may bear (`EXPENSE_DAYS_AHEAD_MAX` after today), `YYYY-MM-DD`, on the company's clock. */
  static latestDay(now: Date, timeZone = 'Africa/Tunis'): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(now.getTime() + EXPENSE_DAYS_AHEAD_MAX * 24 * 3600 * 1000));
  }

  /** @throws InvalidExpenseException */
  static create(props: {
    id: string;
    organizationId: string;
    worksiteId: string;
    recordedBy: { id: string; label: string };
    data: ICreateExpense;
    now?: Date;
  }): NewExpense {
    const { data } = props;
    if (!isExpenseAmount(data.amount)) {
      throw new InvalidExpenseException('amount', 'An amount above zero, in whole millimes, within the bound');
    }
    if (!DAY.test(data.spentOn) || Number.isNaN(Date.parse(`${data.spentOn}T00:00:00Z`))) {
      throw new InvalidExpenseException('spentOn', 'Not a date');
    }
    if (new Date(`${data.spentOn}T00:00:00Z`).toISOString().slice(0, 10) !== data.spentOn) {
      throw new InvalidExpenseException('spentOn', 'Not a day of the calendar');
    }
    if (data.spentOn > NewExpense.latestDay(props.now ?? new Date())) {
      throw new InvalidExpenseException('spentOn', 'Not in the future');
    }
    if (!TYPES.has(data.type)) {
      throw new InvalidExpenseException('type', 'Not a kind of expense');
    }
    if (!PAID_FROM.has(data.paidFrom)) {
      throw new InvalidExpenseException('paidFrom', 'Not a source of money');
    }
    if (data.workerId && data.type !== ExpenseType.ADVANCE) {
      // The same refusal as a worker not of this worksite: it says nothing of the worker named.
      throw new InvalidExpenseException('workerId', WORKER_REFUSED);
    }
    if (data.subcontractId && data.type !== ExpenseType.SUBCONTRACTING) {
      throw new ExpenseSubcontractMismatchException();
    }
    if (data.equipmentId && !PAYS_A_MACHINE.has(data.type)) {
      throw new InvalidExpenseException('equipmentId', EQUIPMENT_REFUSED);
    }
    return new NewExpense(
      props.id,
      props.organizationId,
      props.worksiteId,
      data.type,
      data.amount,
      data.spentOn,
      data.label?.trim() || null,
      data.supplier?.trim() || null,
      data.paidFrom,
      data.taskId ?? null,
      data.receiptFileId ?? null,
      data.workerId ?? null,
      data.subcontractId ?? null,
      data.equipmentId ?? null,
      data.clientId ?? null,
      props.recordedBy.id,
      props.recordedBy.label,
    );
  }
}

/** What an expense recorded under a key said: enough to tell a replay from another entry. */
export interface RecordedExpense {
  worksiteId: string;
  type: string;
  amount: number;
  spentOn: string;
  label: string | null;
  supplier: string | null;
  paidFrom: string;
  taskId: string | null;
  receiptFileId: string | null;
  workerId: string | null;
  subcontractId: string | null;
  equipmentId: string | null;
}

/** The same entry sent again — the phone did not hear the answer — rather than another one under a reused key. */
export function sameExpense(recorded: RecordedExpense, asked: RecordedExpense): boolean {
  return (
    recorded.worksiteId === asked.worksiteId &&
    recorded.type === asked.type &&
    recorded.amount === asked.amount &&
    recorded.spentOn === asked.spentOn &&
    recorded.label === asked.label &&
    recorded.supplier === asked.supplier &&
    recorded.paidFrom === asked.paidFrom &&
    recorded.taskId === asked.taskId &&
    recorded.receiptFileId === asked.receiptFileId &&
    recorded.workerId === asked.workerId &&
    recorded.subcontractId === asked.subcontractId &&
    recorded.equipmentId === asked.equipmentId
  );
}

/** What a request asks, read as the recorded row would say it. */
export function askedExpense(worksiteId: string, data: ICreateExpense): RecordedExpense {
  return {
    worksiteId,
    type: data.type,
    amount: data.amount,
    spentOn: data.spentOn,
    label: data.label?.trim() || null,
    supplier: data.supplier?.trim() || null,
    paidFrom: data.paidFrom,
    taskId: data.taskId ?? null,
    receiptFileId: data.receiptFileId ?? null,
    workerId: data.workerId ?? null,
    subcontractId: data.subcontractId ?? null,
    equipmentId: data.equipmentId ?? null,
  };
}

/**
 * The reason an expense is cancelled, as kept: trimmed, and saying something —
 * a letter or a digit that shows. Checked here as well as by the DTO.
 * @throws InvalidExpenseException
 */
export function cancelReason(reason: string): string {
  const said = reason.trim();
  if (!saysSomething(said)) {
    throw new InvalidExpenseException('reason', 'A reason that says something');
  }
  return said;
}
