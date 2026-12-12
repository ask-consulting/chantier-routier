import { IAccessGrant, ICreateExpense } from '@chantia/shared';

export class RecordExpenseCommand {
  constructor(
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly userId: string,
    public readonly data: ICreateExpense,
    /** `purchase:read` on the worksite: a contract is read under it (docs/35 §4) — without it, one named is unknown. */
    public readonly readsContracts = false,
  ) {}
}

export class CancelExpenseCommand {
  constructor(
    public readonly expenseId: string,
    public readonly userId: string,
    public readonly reason: string,
  ) {}
}

/** Every expense of the worksite, amounts included: `expense:read`. */
export class GetExpensesQuery {
  constructor(public readonly worksiteId: string) {}
}

/** Only those the caller entered: what a foreman who records but does not read sees of his own. */
export class GetMyExpensesQuery {
  constructor(
    public readonly worksiteId: string,
    public readonly userId: string,
  ) {}
}

/** Who an advance may be given to on the worksite: its active team, `{ id, name }` only (`expense:record`). */
export class GetExpenseWorkersQuery {
  constructor(public readonly worksiteId: string) {}
}

/** The machines an expense of that day may pay on the worksite: those assigned to it then (`expense:record`). */
export class GetExpenseEquipmentQuery {
  constructor(
    public readonly worksiteId: string,
    public readonly on: unknown,
  ) {}
}

/** A short-lived link to the receipt: for `expense:read` on its worksite, or whoever entered it. */
export class GetExpenseReceiptQuery {
  constructor(
    public readonly expenseId: string,
    public readonly userId: string,
    public readonly grant: IAccessGrant,
  ) {}
}
