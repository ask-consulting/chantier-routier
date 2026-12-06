/**
 * What an expense paid for. The first five came with the cost model; the
 * others are what a site foreman pays out of the till, day to day.
 */
export enum ExpenseType {
  LABOR = 'labor',
  MATERIALS = 'materials',
  EQUIPMENT = 'equipment',
  SUBCONTRACTING = 'subcontracting',
  FUEL = 'fuel',
  RENTAL = 'rental',
  /** An advance on a worker's pay. */
  ADVANCE = 'advance',
  REPAIR = 'repair',
  OTHER = 'other',
}

/** Where the money came from. `own_pocket`: owed back to the person — not settled here. */
export enum ExpensePaidFrom {
  WORKSITE_CASH = 'worksite_cash',
  COMPANY = 'company',
  OWN_POCKET = 'own_pocket',
}
