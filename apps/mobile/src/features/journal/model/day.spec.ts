import { dayOrToday, formatDay, nextDay, siteTime } from './day';

const NOW = new Date('2026-12-06T23:30:00Z'); // 00:30 on the 7th in Tunis

describe('a day of the journal', () => {
  it('is the one a link asks for, else today on the site’s clock — never a day to come, never a made-up one', () => {
    expect(dayOrToday('2026-12-01', NOW)).toBe('2026-12-01');
    expect(dayOrToday(undefined, NOW)).toBe('2026-12-07');
    expect(dayOrToday('2026-12-08', NOW)).toBe('2026-12-07');
    expect(dayOrToday('2026-02-30', NOW)).toBe('2026-12-07');
    expect(dayOrToday('../x', NOW)).toBe('2026-12-07');
    expect(dayOrToday(['2026-12-01'], NOW)).toBe('2026-12-07');
  });

  it('steps a calendar day at a time, across months and years', () => {
    expect(nextDay('2026-12-31', 1)).toBe('2027-01-01');
    expect(nextDay('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('is written as the day itself, and its times on the site’s clock', () => {
    expect(formatDay('2026-12-05', 'fr')).toMatch(/samedi 5 décembre 2026/);
    expect(siteTime('2026-12-05T06:45:00Z', 'fr')).toBe('07:45');
  });
});
