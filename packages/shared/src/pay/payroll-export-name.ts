/*
 * The `Content-Disposition` of a month's export (docs/34 §3.2): the month and
 * the company only, never a person. Two parameters — `filename`, the safe
 * ASCII fallback with the month alone, and `filename*`, the company's name
 * encoded per the RFC 5987 attr-char.
 */

/** The most code points of the company's name in the file's name — code points, not UTF-16 units. */
export const PAYROLL_EXPORT_NAME_MAX = 60;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Taken out of the company's name: controls and line breaks, direction marks and isolates, format characters, and what breaks a header or a path. */
const UNSAFE = /[\p{Cc}\p{Cf}\u2028\u2029/\\";]/gu;
/** The RFC 5987 attr-char left as they are — `'`, `(`, `)`, `*` and `!` always encoded. */
const ATTR_CHAR = /^[A-Za-z0-9#$&+\-.^_|~]$/;

/** A code point's UTF-8 bytes — shared runs where neither the DOM's nor Node's encoder is typed. A lone surrogate is U+FFFD, as an encoder writes it. */
function utf8(codePoint: number): number[] {
  const point = codePoint >= 0xd800 && codePoint <= 0xdfff ? 0xfffd : codePoint;
  if (point < 0x80) {
    return [point];
  }
  if (point < 0x800) {
    return [0xc0 | (point >> 6), 0x80 | (point & 0x3f)];
  }
  if (point < 0x10000) {
    return [0xe0 | (point >> 12), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f)];
  }
  return [0xf0 | (point >> 18), 0x80 | ((point >> 12) & 0x3f), 0x80 | ((point >> 6) & 0x3f), 0x80 | (point & 0x3f)];
}

/** A text as RFC 5987 `value-chars`: every UTF-8 byte outside attr-char as `%XX`. Not `encodeURIComponent`, which lets `'()*!` through. */
export function rfc5987Value(text: string): string {
  let out = '';
  for (const char of text) {
    if (ATTR_CHAR.test(char)) {
      out += char;
      continue;
    }
    for (const byte of utf8(char.codePointAt(0)!)) {
      out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
}

/** The company's name as it may go in the file's name: what is unsafe taken out, trimmed, then cut at `PAYROLL_EXPORT_NAME_MAX` code points. */
export function exportCompanyName(name: string): string {
  return Array.from(name.replace(UNSAFE, '').trim()).slice(0, PAYROLL_EXPORT_NAME_MAX).join('').trim();
}

/**
 * `attachment; filename="paie-2026-11.csv"; filename*=UTF-8''paie-2026-11-<company>.csv`.
 * A company's name empty once filtered gives the fallback alone. A month that
 * is not `YYYY-MM` throws: the route checks it first (400 `invalidMonth`).
 */
export function payrollExportDisposition(month: string, companyName: string): string {
  if (!MONTH.test(month)) {
    throw new Error('payrollExportDisposition: the month is not YYYY-MM');
  }
  const fallback = `paie-${month}.csv`;
  const company = exportCompanyName(companyName);
  const header = `attachment; filename="${fallback}"`;
  return company === '' ? header : `${header}; filename*=UTF-8''${rfc5987Value(`paie-${month}-${company}.csv`)}`;
}
