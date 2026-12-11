import { describe, expect, it } from 'vitest';
import { PayBasis } from '../enums/plan.enums';
import { csvDinars, csvNumber } from '../interfaces/dao-export.interface';
import { EMPLOYER_CHARGE_RATE_MAX_BP, isEmployerChargeRate, type IPayrollLine } from '../interfaces/payroll.interface';
import { employerChargeBase, employerCharges, employerCostOf } from './employer-cost';
import { exportCompanyName, payrollExportDisposition, PAYROLL_EXPORT_NAME_MAX, rfc5987Value } from './payroll-export-name';
import { PAYROLL_CSV_COLUMNS, payrollCsv } from './payroll-csv';

const line = (workerName: string, over: Partial<IPayrollLine> = {}): IPayrollLine => ({
  workerId: `w-${workerName}`,
  workerName,
  presentDays: 20,
  hours: 160,
  extraHours: 0,
  gross: 1_000_000,
  lumpSums: 0,
  reimbursements: 0,
  advances: 0,
  carriedOwed: 0,
  regularization: 0,
  net: 1_000_000,
  owedNext: 0,
  unvalidatedDays: 0,
  unratedDays: 0,
  pendingLumpSumTasks: 0,
  ...over,
});
const rows = (csv: string) => csv.slice(1).split('\r\n').slice(0, -1).map((row) => row.split(';'));

describe('the employer cost (docs/34 §4)', () => {
  it('counts the charges on the salary only — gross, lump sums, regularization — never reimbursements, advances or carry', () => {
    const base = employerChargeBase(line('A', { gross: 900_000, lumpSums: 100_000, regularization: -50_000, reimbursements: 7_000, advances: 300_000, carriedOwed: 20_000 }));
    expect(base).toBe(950_000);
  });

  it('rounds by roundMinor, a negative base giving negative charges, no floor', () => {
    // 1 001 × 25,75 % = 257,7575 → 258 millimes.
    expect(employerCharges(1_001, 2_575)).toBe(258);
    // −1 001 × 25,75 % = −257,7575 → −258: the same rounding both ways.
    expect(employerCharges(-1_001, 2_575)).toBe(-258);
    expect(employerCharges(1_000_000, 0)).toBe(0);
    expect(employerCharges(1_000_000, 10_000)).toBe(1_000_000);
  });

  it('says « not set » as null, never 0', () => {
    expect(employerCharges(1_000_000, null)).toBeNull();
    expect(employerCostOf(line('A'), null)).toEqual({ charges: null, cost: null });
    expect(employerCostOf(line('A'), 2_575)).toEqual({ charges: 257_500, cost: 1_257_500 });
  });
});

describe('the numbers of a CSV, in shared now (docs/34 §3.1)', () => {
  it.each([[1_234_567, '1234,567'], [5, '0,005'], [0, '0,000'], [-1500, '-1,500'], [-5, '-0,005']])('writes %d millimes as %s dinars', (value, text) => {
    expect(csvDinars(value)).toBe(text);
  });
  it.each([[1200.5, '1200,5'], [25.75, '25,75'], [0, '0']])('writes %d as %s', (value, text) => {
    expect(csvNumber(value)).toBe(text);
  });
  it.each([[1.5], [Number.NaN], [Number.POSITIVE_INFINITY], [2 ** 53]])('refuses %d millimes: money is a safe integer', (value) => {
    expect(() => csvDinars(value)).toThrow(RangeError);
  });
  it.each([[Number.NaN], [Number.POSITIVE_INFINITY], [Number.NEGATIVE_INFINITY]])('refuses %d as a number', (value) => {
    expect(() => csvNumber(value)).toThrow(RangeError);
  });
});

describe('isEmployerChargeRate', () => {
  it.each([[0], [4250], [EMPLOYER_CHARGE_RATE_MAX_BP]])('takes %d basis points', (bp) => {
    expect(isEmployerChargeRate(bp)).toBe(true);
  });
  it.each([[-1], [EMPLOYER_CHARGE_RATE_MAX_BP + 1], [12.5], [Number.NaN], ['4250'], [null]])('refuses %s', (bp) => {
    expect(isEmployerChargeRate(bp)).toBe(false);
  });
});

describe('payrollCsv', () => {
  const month = {
    month: '2026-11',
    employerChargeRateBp: 2_575,
    lines: [
      line('Ali Ben Salah', { payBasis: PayBasis.DAY, hours: 160.1, extraHours: 0.25 }),
      line('سامي', { payBasis: PayBasis.MONTH, gross: 1_001, net: 1_001, regularization: -2_002, owedNext: -1_001, hours: 0.2 }),
    ],
  };

  it('writes the BOM, French headers, `;` and CRLF', () => {
    const csv = payrollCsv(month);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(rows(csv)[0]).toEqual([...PAYROLL_CSV_COLUMNS]);
  });

  it('writes a row per line, amounts in dinars, a negative kept as a number, Arabic names as they are', () => {
    const [, ali, sami] = rows(payrollCsv(month));
    expect(ali).toEqual(['2026-11', 'Ali Ben Salah', 'au jour', '20', '160,1', '0,25', '1000,000', '0,000', '0,000', '0,000', '0,000', '0,000', '1000,000', '0,000', '25,75', '257,500', '1257,500']);
    // Base 1 001 − 2 002 = −1 001: charges −258, cost −1 259.
    expect(sami).toEqual(['2026-11', 'سامي', 'au mois', '20', '0,2', '0', '1,001', '0,000', '-2,002', '0,000', '0,000', '0,000', '1,001', '-1,001', '25,75', '-0,258', '-1,259']);
  });

  it('ends with a total row, each column the sum of the lines — to the millime, never worked out on the total', () => {
    const total = rows(payrollCsv(month)).at(-1)!;
    expect(total.slice(0, 3)).toEqual(['2026-11', 'Total du mois', '']);
    // 160,1 + 0,2 written as 160,3, not 160,29999999999998.
    expect(total.slice(3, 6)).toEqual(['40', '160,3', '0,25']);
    expect(total.slice(6, 14)).toEqual(['1001,001', '0,000', '-2,002', '0,000', '0,000', '0,000', '1001,001', '-1,001']);
    // 257 500 + (−258), and 1 257 500 + (−1 259): the sum of the rows.
    expect(total.slice(14)).toEqual(['25,75', '257,242', '1256,241']);
  });

  it('sums the rounded charges of the lines, never the charges of the summed base', () => {
    // Each line: 1 001 × 25,75 % = 257,7575 → 258, so 774 for three. On the total: 3 003 × 25,75 % = 773,2725 → 773.
    const three = [line('A', { gross: 1_001 }), line('B', { gross: 1_001 }), line('C', { gross: 1_001 })];
    expect(rows(payrollCsv({ month: '2026-11', employerChargeRateBp: 2_575, lines: three })).at(-1)!.slice(15)).toEqual(['0,774', '3,777']);
  });

  it('counts no reimbursement, advance or carry in the charges', () => {
    const moved = line('A', { reimbursements: 50_000, advances: 300_000, carriedOwed: 20_000 });
    expect(rows(payrollCsv({ month: '2026-11', employerChargeRateBp: 2_575, lines: [moved] }))[1]!.slice(15)).toEqual(['257,500', '1257,500']);
  });

  it('leaves the rate, the charges and the cost empty when the rate is not set — never 0', () => {
    for (const row of rows(payrollCsv({ ...month, employerChargeRateBp: null })).slice(1)) {
      expect(row.slice(14)).toEqual(['', '', '']);
    }
    expect(rows(payrollCsv({ month: '2026-11', lines: [line('A')] })).at(-1)!.slice(14)).toEqual(['', '', '']);
  });

  it('never lets a name become a formula: a right-to-left override before `=`, a full-width `\uFF1D`, a leading minus', () => {
    const names = ['\u202E=HYPERLINK("http://x")', '\uFF1D1+1', '-2+3', '@SUM(A1)', '\u200B=1'];
    const csv = payrollCsv({ month: '2026-11', employerChargeRateBp: null, lines: names.map((name) => line(name)) });
    const cells = rows(csv).slice(1, -1).map((row) => row[1]);
    expect(cells.every((cell) => cell!.startsWith("'") || cell!.startsWith('"\''))).toBe(true);
    // The text written stays the one given.
    expect(csv).toContain(`'\u202E=HYPERLINK(""http://x"")`);
  });

  it('writes no id, no phone, no worksite: the worker’s name only', () => {
    expect(payrollCsv(month)).not.toContain('w-Ali');
  });

  it('a month with no line still writes its headers and a total of zeros', () => {
    const csv = rows(payrollCsv({ month: '2026-11', employerChargeRateBp: 2_575, lines: [] }));
    expect(csv).toHaveLength(2);
    expect(csv[1]!.slice(14)).toEqual(['25,75', '0,000', '0,000']);
  });
});

describe('the name of the exported file (docs/34 §3.2)', () => {
  it('gives the month alone as the ASCII fallback, and the company in filename*', () => {
    expect(payrollExportDisposition('2026-11', 'شركة')).toBe(`attachment; filename="paie-2026-11.csv"; filename*=UTF-8''paie-2026-11-%D8%B4%D8%B1%D9%83%D8%A9.csv`);
  });

  it('encodes `\'()*!` and `%` — not encodeURIComponent, which lets five through', () => {
    expect(rfc5987Value("a'b(c)d*e!f%g h")).toBe('a%27b%28c%29d%2Ae%21f%25g%20h');
    expect(rfc5987Value('A-Z.0_9~#$&+^|')).toBe('A-Z.0_9~#$&+^|');
    // One, two, three and four bytes; a lone surrogate as U+FFFD.
    expect(rfc5987Value('\u00E9\u0634\u20AC\u{1D538}\uD800')).toBe('%C3%A9%D8%B4%E2%82%AC%F0%9D%94%B8%EF%BF%BD');
  });

  it('lets nothing of the name inject into the header: a quote, `;`, a line break, a direction mark taken out; an apostrophe and `%` encoded', () => {
    const header = payrollExportDisposition('2026-11', 'L\'Entreprise "X"; 100%\r\nSet-Cookie: a=b\u202Eevil');
    expect(header).toBe(`attachment; filename="paie-2026-11.csv"; filename*=UTF-8''paie-2026-11-L%27Entreprise%20X%20100%25Set-Cookie%3A%20a%3Dbevil.csv`);
    // One line, two parameters, nothing after.
    expect(header).not.toMatch(/[\r\n]/);
    expect(header.split(';')).toHaveLength(3);
  });

  it('cuts the name at 60 code points — not UTF-16 units — and gives the fallback alone when nothing is left', () => {
    const long = '𝔸'.repeat(PAYROLL_EXPORT_NAME_MAX + 5);
    expect(Array.from(exportCompanyName(long))).toHaveLength(PAYROLL_EXPORT_NAME_MAX);
    expect(payrollExportDisposition('2026-11', '\u202E\u200F/\\";')).toBe('attachment; filename="paie-2026-11.csv"');
    expect(payrollExportDisposition('2026-11', '   ')).toBe('attachment; filename="paie-2026-11.csv"');
  });

  it('refuses a month that is not YYYY-MM', () => {
    for (const bad of ['2026-13', '2026-1', '../x', '2026-11"']) {
      expect(() => payrollExportDisposition(bad, 'X')).toThrow();
    }
  });
});
