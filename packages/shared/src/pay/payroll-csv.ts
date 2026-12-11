import { PayBasis } from '../enums/plan.enums';
import { csvDinars, csvNumber, csvTextCell, DAO_EXPORT_CSV } from '../interfaces/dao-export.interface';
import type { IPayrollLine, IPayrollMonth } from '../interfaces/payroll.interface';
import { employerCostOf } from './employer-cost';

/*
 * The month's pay as a CSV for Excel (docs/34 §3): the conventions of the DAO
 * exports — UTF-8 with its BOM, `;`, CRLF, the decimal comma. Every text cell
 * through `csvTextCell`; every amount through `csvDinars`, a negative kept as
 * a number. Headers in French, the accountants' language. Nothing of a
 * worker but their name: no id, no phone, no address, no worksite.
 */

/** The columns, in their order (docs/34 §3.2). */
export const PAYROLL_CSV_COLUMNS = [
  'Mois',
  'Ouvrier',
  'Base de paie',
  'Jours présents',
  'Heures',
  'Heures au-delà de la journée',
  'Brut',
  'Forfaits',
  'Régularisation',
  'Remboursements',
  'Avances',
  'Report du mois précédent',
  'Net à payer',
  'Reste dû au mois suivant',
  'Coefficient de charges (%)',
  'Charges patronales estimées',
  'Coût employeur',
] as const;

/** The total row's label, in the « Ouvrier » column. */
// « Total du mois », never « Total » alone: a worker may be named so.
export const PAYROLL_CSV_TOTAL = 'Total du mois';

const BASIS: Record<PayBasis, string> = {
  [PayBasis.HOUR]: 'à l’heure',
  [PayBasis.DAY]: 'au jour',
  [PayBasis.MONTH]: 'au mois',
};

type Amounts = Pick<IPayrollLine, 'gross' | 'lumpSums' | 'regularization' | 'reimbursements' | 'advances' | 'carriedOwed' | 'net' | 'owedNext'>;
const AMOUNTS: (keyof Amounts)[] = ['gross', 'lumpSums', 'regularization', 'reimbursements', 'advances', 'carriedOwed', 'net', 'owedNext'];

/** Days and hours summed: to the thousandth, so that floats added never write `0,30000000000000004`. */
const thousandths = (value: number): number => Math.round(value * 1000) / 1000;
const orEmpty = (amount: number | null): string => (amount === null ? '' : csvDinars(amount));

/**
 * `GET /payroll/:month/export.csv` (docs/34 §3), each status with one meaning
 * — the screen asks for a blob and tells the refusals apart by status alone:
 * - 200: the file, `text/csv; charset=utf-8`, `Cache-Control: no-store`,
 *   `X-Content-Type-Options: nosniff`, named by `payrollExportDisposition`. A
 *   month closed with no line is 200 too — its header alone — and logged
 *   (`lastExport.lines: 0`). Every export is logged before the file is sent;
 *   a refusal logs none.
 * - 400 `PAYROLL_ERRORS.invalidMonth`, field `month`: not `YYYY-MM`, or not
 *   begun yet.
 * - 403: no `payroll:read` on every worksite — a list of worksites is not
 *   enough.
 * - 409 `PAYROLL_ERRORS.notClosed`, field `month`: the route's only 409.
 * - Never 404 nor 422.
 */

/**
 * The file of a month: a row per line, in the order given — the screen's, by
 * name — then a total row, each column the sum of the lines: the file adds up
 * to the millime. The rate is the month's (`employerChargeRateBp`), frozen at
 * its closing; empty cells when it is not set, never 0.
 */
export function payrollCsv(month: Pick<IPayrollMonth, 'month' | 'lines' | 'employerChargeRateBp'>): string {
  const rateBp = month.employerChargeRateBp ?? null;
  const rate = rateBp === null ? '' : csvNumber(rateBp / 100);
  const monthCell = csvTextCell(month.month);
  let charges: number | null = rateBp === null ? null : 0;
  let cost: number | null = rateBp === null ? null : 0;
  const sums = Object.fromEntries(AMOUNTS.map((key) => [key, 0])) as Record<keyof Amounts, number>;
  let presentDays = 0;
  let hours = 0;
  let extraHours = 0;

  const rows = month.lines.map((line) => {
    const employer = employerCostOf(line, rateBp);
    for (const key of AMOUNTS) {
      sums[key] += line[key];
    }
    presentDays += line.presentDays;
    hours += line.hours;
    extraHours += line.extraHours;
    if (charges !== null && cost !== null) {
      charges += employer.charges ?? 0;
      cost += employer.cost ?? 0;
    }
    return [
      monthCell,
      csvTextCell(line.workerName),
      csvTextCell(line.payBasis ? BASIS[line.payBasis] : ''),
      csvNumber(line.presentDays),
      csvNumber(line.hours),
      csvNumber(line.extraHours),
      ...AMOUNTS.map((key) => csvDinars(line[key])),
      rate,
      orEmpty(employer.charges),
      orEmpty(employer.cost),
    ];
  });
  const total = [
    monthCell,
    csvTextCell(PAYROLL_CSV_TOTAL),
    '',
    csvNumber(thousandths(presentDays)),
    csvNumber(thousandths(hours)),
    csvNumber(thousandths(extraHours)),
    ...AMOUNTS.map((key) => csvDinars(sums[key])),
    rate,
    orEmpty(charges),
    orEmpty(cost),
  ];
  const table = [PAYROLL_CSV_COLUMNS.map(csvTextCell), ...rows, total];
  return DAO_EXPORT_CSV.bom + table.map((row) => row.join(DAO_EXPORT_CSV.separator) + DAO_EXPORT_CSV.lineEnd).join('');
}
