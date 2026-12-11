import { describe, expect, it } from 'vitest';
import { siteTime } from './journal-view';

describe('siteTime', () => {
  it('reads the site’s clock on 24 hours, in both languages — never « PM » nor « م », which a narrow screen leaves alone on its line', () => {
    expect(siteTime('2026-12-11T15:05:00.000Z', 'fr')).toBe('16:05');
    expect(siteTime('2026-12-11T15:05:00.000Z', 'ar')).toBe('16:05');
    expect(siteTime('2026-12-11T06:45:00.000Z', 'fr')).toBe('07:45');
  });
});
