// Enums
export * from './enums/worksite.enums';
export * from './enums/client.enums';
export * from './enums/purchase.enums';
export * from './enums/expense.enums';
export * from './enums/expense.labels';
export * from './enums/control.enums';
export * from './enums/control.labels';
export * from './enums/journal.enums';
export * from './enums/hse.enums';
export * from './enums/journal.labels';
export * from './enums/contract.enums';
export * from './enums/measurement.enums';
export * from './enums/equipment.enums';
export * from './enums/user.enums';
export * from './enums/permission.enums';
export * from './enums/locale.enums';
export * from './enums/access-request.enums';
export * from './enums/plan.enums';
export * from './enums/material.enums';

// Authorization (role → permissions matrix, shared by API, web and mobile)
export * from './access/role-permissions';
export * from './access/access-grant';
export * from './access/permission-catalog';
export * from './access/external-access';
export * from './access/usable-account';
export * from './files/file-type';
export * from './files/file-kinds';
export * from './files/storage-usage';

// Password policy: not here. It carries a 10,000-word blocklist that only the
// API needs, and this package is CommonJS, so a bundler cannot drop what a
// screen does not use. Import it from `@chantia/shared/security`. What a form shows of
// it — the minimum length, the rules' names — comes from here, without the list.
export * from './security/password-rules';

// Interfaces (shared transport contracts API <-> web <-> mobile)
export * from './interfaces/worksite.interface';
export * from './interfaces/client.interface';
export * from './interfaces/supplier.interface';
export * from './interfaces/purchase.interface';
export * from './interfaces/expense.interface';
export * from './interfaces/subcontract.interface';
export * from './expenses/expense-rules';
export * from './interfaces/journal.interface';
export * from './interfaces/hse.interface';
export * from './journal/journal-rules';
export * from './interfaces/control-check.interface';
export * from './control/control-rules';
export * from './interfaces/contract.interface';
export * from './interfaces/contract-import.interface';
export * from './interfaces/worksite-contract.interface';
export * from './interfaces/dao-import.interface';
export * from './interfaces/dao-export.interface';
export * from './dao/dao-proposal';
export * from './interfaces/measurement.interface';
export * from './interfaces/equipment.interface';
export * from './interfaces/equipment-assignment.interface';
export * from './interfaces/equipment-log.interface';
export * from './interfaces/organization.interface';
export * from './interfaces/user.interface';
export * from './interfaces/worker.interface';
export * from './interfaces/invitation.interface';
export * from './interfaces/auth.interface';
export * from './interfaces/session.interface';
export * from './sessions/device';
export * from './interfaces/access-request.interface';
export * from './interfaces/access.interface';
export * from './interfaces/file.interface';
export * from './interfaces/plan.interface';
export * from './interfaces/worksite-plan.interface';
export * from './interfaces/plan-proposal.interface';
export * from './interfaces/material.interface';
export * from './interfaces/material-consumption.interface';
export * from './interfaces/attendance.interface';
export * from './interfaces/attendance-position.interface';
export * from './interfaces/rate-change.interface';

// Money: whole numbers of the smallest unit, formatted per currency
export * from './money/money';
export * from './money/typed-money';
export * from './numbers/typed-decimal';
export * from './numbers/quantity';

// Planning dates: proposed from a period, rolled up the tree
export * from './planning/schedule';
export * from './planning/progress';
export * from './planning/summary';
export * from './planning/pay';
export * from './planning/materials';
export * from './planning/task-options';
export * from './planning/links';

// The daily roll call: which task a day is costed on, and when it is locked
export * from './attendance/attendance';
export * from './attendance/attendance-month';
export * from './attendance/position-rules';
export * from './attendance/like-yesterday';

// Pay: the rate in force on a day, and what a day costs at it
export * from './pay/rates';
export * from './pay/payroll';
export * from './pay/monthly';
export * from './pay/payroll-validation';
export * from './pay/employer-cost';
export * from './pay/payroll-csv';
export * from './pay/payroll-export-name';
export * from './interfaces/payroll.interface';
export * from './interfaces/reimbursement.interface';
export * from './interfaces/my-reimbursements.interface';

// The worksite's activity feed (docs/26)
export * from './interfaces/activity.interface';
export * from './activity/activity-rules';
export * from './activity/activity-pages';

// The public demonstration
export * from './demo/demo';

// Pure business computations (reusable on server & offline on mobile)
export * from './costs/worksite-costs';
export * from './costs/cost-rules';
export * from './costs/figures';
export * from './costs/finances';
export * from './costs/finance-view';
export * from './enums/cost.enums';
export * from './interfaces/cost-report.interface';

// Client naming and contact rules — the API stores what the form previews
export * from './clients/client-rules';
export * from './suppliers/supplier-rules';
export * from './purchases/purchase-rules';
export * from './purchases/delivery-rules';

// The contract schedule (bordereau): items, their value, how tasks share them
export * from './contract/contract-rules';
export * from './contract/pk';
export * from './contract/linear';
export * from './contract/duration';
export * from './contract/contract-import';
export * from './contract/worksite-contract-rules';
export * from './contract/contract-totals';
// Measurement statements (attachements): what each period keeps, signed by the client's side
export * from './measurement/measurement-rules';

// Equipment: what a machine costs per day (the catalog itself lives in the database)
export * from './equipment/equipment-costs';
export * from './equipment/assignment-rules';
export * from './equipment/equipment-log-rules';
export * from './http/api-error';
export * from './http/send-id';
export * from './http/session-attempt';
export * from './i18n/messages';
export * from './text/says-something';
export * from './text/tell-apart';
export * from './text/clean-text';
export * from './text/plain-text-length';
export * from './errors/scrub-error-event';
