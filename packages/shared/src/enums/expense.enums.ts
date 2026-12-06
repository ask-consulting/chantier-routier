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
  /**
   * An advance on a worker's pay. It names no worker yet and does not touch
   * the pay: a plain cost of the worksite until the link to the pay (#203).
   */
  ADVANCE = 'advance',
  REPAIR = 'repair',
  OTHER = 'other',
}

/** Where the money came from. `own_pocket`: owed back to the person — not settled here yet (#203). */
export enum ExpensePaidFrom {
  WORKSITE_CASH = 'worksite_cash',
  COMPANY = 'company',
  OWN_POCKET = 'own_pocket',
}
