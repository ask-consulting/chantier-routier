import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { formatAmount, formatDate, formatMoment } from './format';
import { today } from './typed';
import { setCurrency } from './currency';

/**
 * Two functions, and one decision each that a reader of the code would not guess.
 *
 * Both are about *absence*: a missing amount is an em dash and never `0 DT`,
 * because zero is a real figure — a chantier with no budget entered and one
 * budgeted at nothing are not the same thing, and a table that shows them alike
 * hides the first.
 *
 * The Arabic case pins the choice made in `shared/i18n/config.ts`: Latin digits,
 * because Maghreb business writing uses them and a French-speaking site manager
 * reading the same column would lose Eastern Arabic numerals entirely.
 */

describe('formatAmount', () => {
  it('shows an em dash for a missing amount, never zero', () => {
    expect(formatAmount(null, 'fr')).toBe('—');
    expect(formatAmount(undefined, 'fr')).toBe('—');
  });

  it('shows a real zero as a real zero', () => {
    expect(formatAmount(0, 'fr')).not.toBe('—');
    expect(formatAmount(0, 'fr')).toMatch(/0/);
  });

  it('formats in dinars, the millimes always written (shared formatMoney)', () => {
    const formatted = formatAmount(12500400, 'fr');

    expect(formatted).toBe('\u2068\u206612\u202f500,400\u2069\u00a0DT\u2069');
  });

  it('rounds a fraction of a millime once, as the API rounds — never a crash on a computed preview', () => {
    expect(formatAmount(1500.6, 'fr')).toBe(formatAmount(1501, 'fr'));
    expect(formatAmount(Number.NaN, 'fr')).toBe('—');
  });

  it('writes the biggest amount the API takes, and says one past it — no dash, no crash', () => {
    expect(formatAmount(Number.MAX_SAFE_INTEGER, 'fr')).toMatch(/740,991/);
    expect(formatAmount(Number.MAX_SAFE_INTEGER + 1, 'fr')).toBe('montant trop grand');
    expect(formatAmount(-Number.MAX_SAFE_INTEGER - 1, 'ar')).toBe('مبلغ كبير برشا');
  });

  it('keeps Latin digits in Arabic', () => {
    const formatted = formatAmount(12500000, 'ar');

    expect(formatted).toMatch(/12/);
    // Eastern Arabic numerals (٠-٩) must not appear.
    expect(formatted).not.toMatch(/[٠-٩]/);
  });
});

describe('formatDate', () => {
  it('shows an em dash for a missing date', () => {
    expect(formatDate(null, 'fr')).toBe('—');
    expect(formatDate(undefined, 'fr')).toBe('—');
    expect(formatDate('', 'fr')).toBe('—');
  });

  it('formats an ISO date for the reading language', () => {
    expect(formatDate('2026-03-15', 'fr')).toMatch(/15/);
    expect(formatDate('2026-03-15', 'fr')).toMatch(/2026/);
  });

  it.each(['America/Los_Angeles', 'Africa/Tunis', 'Pacific/Kiritimati'])('says the day itself, whatever the browser’s zone: %s', (zone) => {
    vi.stubEnv('TZ', zone);
    try {
      expect(new Date('2026-12-05T12:00:00Z').getTimezoneOffset()).toBe({ 'America/Los_Angeles': 480, 'Africa/Tunis': -60, 'Pacific/Kiritimati': -840 }[zone]);
      expect(formatDate('2026-12-05', 'fr')).toBe('5 déc. 2026');
      // An instant: its day in Tunis, half past midnight there.
      expect(formatDate('2026-12-04T23:30:00.000Z', 'fr')).toBe('5 déc. 2026');
      expect(formatDate('2026-12-05T22:30:00.000Z', 'fr')).toBe('5 déc. 2026');
      expect(formatMoment('2026-12-04T23:30:00.000Z', 'fr')).toBe('5 déc. 2026, 00:30');
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-04T23:30:00.000Z') });
      expect(today()).toBe('2026-12-05');
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it('keeps Latin digits in Arabic here too', () => {
    const formatted = formatDate('2026-03-15', 'ar');

    expect(formatted).toMatch(/2026/);
    expect(formatted).not.toMatch(/[٠-٩]/);
  });

  it('reads an amount in the organization’s currency', () => {
    setCurrency('EUR');
    try {
      const formatted = formatAmount(1250, 'fr');

      expect(formatted).toMatch(/12,50/);
      expect(formatted).toMatch(/EUR/);
    } finally {
      setCurrency(null);
    }
  });

  it('shows the millimes of a rate when asked to', () => {
    expect(formatAmount(6500, 'fr')).toMatch(/6,500/);
  });
});

describe('the day it is', () => {
  it('is never read in UTC, where the first hour in Tunis is still the day before: `today()` or `siteToday`', () => {
    const src = join(process.cwd(), 'src');
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((path) => /\.tsx?$/.test(path) && !/\.spec\.tsx?$/.test(path))
      .map((path) => [path, readFileSync(join(src, path), 'utf8')] as const);
    expect(files.length).toBeGreaterThan(200);
    const CUT = /new Date\(\)\.toISOString\(\)\.slice|(?:At|since)\.slice\(0, 10\)/;
    expect(files.filter(([, text]) => CUT.test(text)).map(([path]) => path)).toEqual([]);
  });
});
