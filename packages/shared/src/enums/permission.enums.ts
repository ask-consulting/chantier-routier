/**
 * Fine-grained capabilities. A route is guarded by the *capability* it needs,
 * never by the list of roles that happen to have it today — adding a role or
 * moving a capability between roles then touches one table
 * (`ROLE_PERMISSIONS`) instead of every controller.
 *
 * Naming: `<resource>:<action>`.
 *   - `read`   — see the resource.
 *   - `record` — create field data from the site (timesheets, expenses).
 *   - `manage` — full write: create, update, delete, and correct others' data.
 */
export enum Permission {
  /** Read the tenant's own settings (name, currency). */
  ORGANIZATION_READ = 'organization:read',
  ORGANIZATION_MANAGE = 'organization:manage',

  USER_READ = 'user:read',
  /** Create accounts, change roles, deactivate. Admin territory. */
  USER_MANAGE = 'user:manage',

  WORKSITE_READ = 'worksite:read',
  WORKSITE_MANAGE = 'worksite:manage',

  /** Clients and their contacts — who the worksites are built for. */
  CLIENT_READ = 'client:read',
  CLIENT_MANAGE = 'client:manage',
  /** The company's suppliers — who materials are bought from. */
  SUPPLIER_READ = 'supplier:read',
  SUPPLIER_MANAGE = 'supplier:manage',
  /** A worksite's purchase orders. Prices stay behind `budget:read`. */
  PURCHASE_READ = 'purchase:read',
  /** Issue and cancel a worksite's purchase orders. */
  PURCHASE_ORDER = 'purchase:order',
  /** Record what arrived on site against an order — quantities, no prices. */
  DELIVERY_RECORD = 'delivery:record',

  /**
   * The worksite's contract schedule (bordereau): its items, and the tasks
   * they are spread over. Prices and values stay behind `budget:read`.
   */
  CONTRACT_READ = 'contract:read',
  /** Write the schedule's items, and link them to the planning's tasks. */
  CONTRACT_MANAGE = 'contract:manage',
  /** Record the quantities done on the site, day by day, with their PK. */
  QUANTITY_RECORD = 'quantity:record',
  /**
   * Correct a quantity already recorded — or cancel it, to 0 — with a reason,
   * kept with what it said before. The site manager's, as for the roll call.
   */
  QUANTITY_CORRECT = 'quantity:correct',
  /**
   * The worksite's measurement statements (attachements): what was agreed
   * done over each period, item by item — quantities, never money.
   */
  MEASUREMENT_READ = 'measurement:read',
  /** Draw a statement up, adjust its lines with a reason, submit it, take it back. */
  MEASUREMENT_MANAGE = 'measurement:manage',
  /**
   * Sign a submitted statement for the client: the engineer's (maître
   * d'œuvre), an outside account — never the company's own staff, whose
   * signature would mean nothing.
   */
  MEASUREMENT_SIGN = 'measurement:sign',

  /**
   * The fleet: machines owned, leased or hired. Their money — price, payments,
   * daily cost — is additionally behind `budget:read`.
   */
  EQUIPMENT_READ = 'equipment:read',
  EQUIPMENT_MANAGE = 'equipment:manage',
  /**
   * Change what already happened on the planning — delete an assignment that
   * started, move its past days. Frozen for everyone else, because those days
   * are in a worksite's cost. Admin only.
   */
  EQUIPMENT_CORRECT_HISTORY = 'equipment:correct-history',
  /**
   * Record a machine's day on a worksite: hour meter, hours, diesel
   * (docs/30). Never a price — the machine's money stays behind `budget:read`.
   * On a worksite, unlike the fleet's other rights, which are the company's.
   */
  EQUIPMENT_LOG = 'equipment:log',

  /** The material catalog, common and the organization's own additions. */
  MATERIAL_READ = 'material:read',
  /** Add the organization's own materials, rename or remove them. */
  MATERIAL_MANAGE = 'material:manage',
  /**
   * Record what a task used of a material, on a worksite — cancel or replace
   * such a line within its days (docs/25). Quantities only, never a price.
   */
  CONSUMPTION_RECORD = 'consumption:record',

  /** The reference project plans and the organization's own plans. */
  PLAN_READ = 'plan:read',
  /** Copy a reference plan, edit or delete the organization's own plans. */
  PLAN_MANAGE = 'plan:manage',

  /** Enter the progress of a planning's lowest lines, on one's own worksites. */
  PROGRESS_RECORD = 'progress:record',
  /** Reopen a task marked done, with a reason (docs/27): the site manager's, not the foreman's. */
  PROGRESS_REOPEN = 'progress:reopen',

  WORKER_READ = 'worker:read',
  WORKER_MANAGE = 'worker:manage',

  TIMESHEET_READ = 'timesheet:read',
  /** Record hours from the field — the day-to-day act of a foreman or worker. */
  TIMESHEET_RECORD = 'timesheet:record',
  /** Correct or delete somebody else's entry. */
  TIMESHEET_MANAGE = 'timesheet:manage',
  /**
   * Change a roll call after it was validated. docs/02 §6: « un pointage
   * verrouillé ne se modifie que par un conducteur ou un admin » — the foreman
   * validates his day, and may no longer rewrite it afterwards.
   */
  TIMESHEET_CORRECT = 'timesheet:correct',

  EXPENSE_READ = 'expense:read',
  EXPENSE_RECORD = 'expense:record',
  EXPENSE_MANAGE = 'expense:manage',

  /** The site journal (docs/19): read its pages. */
  JOURNAL_READ = 'journal:read',
  /** Weather, notes, photos; withdraw one's own note. */
  JOURNAL_WRITE = 'journal:write',
  /** Close a day; withdraw another's note before the closing. */
  JOURNAL_CLOSE = 'journal:close',

  /**
   * Money: budgets, actual costs, variance. Split out from `worksite:read`
   * on purpose — field staff need the worksite without seeing its margin.
   */
  BUDGET_READ = 'budget:read',
  BUDGET_MANAGE = 'budget:manage',

  /**
   * The month's pay and a worker's statement (docs/21): every worksite of a
   * worker together — so a company permission, never a sum of `budget:read`.
   * A profile scoped to some worksites may not hold it (checked by the API).
   */
  PAYROLL_READ = 'payroll:read',
  /** Close a month of pay; set the charges coefficient and the normal day. */
  PAYROLL_MANAGE = 'payroll:manage',
  /**
   * Validate each line of the month's pay (docs/21): the amount kept — the one
   * worked out, or one corrected with its reason. A company privilege, as the
   * two others; the migration gives it to the profiles holding
   * `payroll:manage`, so that no closing is held the day it ships.
   */
  PAYROLL_VALIDATE = 'payroll:validate',

  /**
   * Safety on the worksite (docs/36): report an accident or a near miss, hold
   * a safety talk — and read back one's own reports, never another's.
   */
  HSE_REPORT = 'hse:report',
  /** Read the worksite's reports, with the victims' names and the photos: health data, maybe (docs/36 §5). */
  HSE_READ = 'hse:read',
  /** Correct and cancel a report, with why; decide and close its actions. */
  HSE_MANAGE = 'hse:manage',

  /** Send a photo or a document to a worksite. Reading one needs only `worksite:read`. */
  FILE_UPLOAD = 'file:upload',
}
