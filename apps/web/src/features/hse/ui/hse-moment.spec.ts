import { describe, expect, it } from 'vitest';
import { when } from './hse-events';
import { momentSaid } from './hse-report-form';

describe('the moment chosen, written in the app’s language (the browser’s field speaks its own)', () => {
  it('fr: day, month in words, 24 h', () => {
    expect(momentSaid('2026-12-10T21:30', 'fr')).toBe('10 déc. 2026, 21:30');
  });

  it('ar: Latin digits and 24 h, never « PM » nor Eastern digits', () => {
    const said = momentSaid('2026-12-10T21:30', 'ar')!;
    expect(said).toContain('21:30');
    expect(said).toContain('2026');
    expect(said).not.toMatch(/[٠-٩]|AM|PM|ص|م\b/);
  });

  it('says nothing while the field is empty or half typed', () => {
    for (const value of ['', '2026-12-10', '2026-12-10T', 'x']) {
      expect(momentSaid(value, 'fr')).toBeUndefined();
    }
  });
});

describe('a report’s moment in the list, Tunis time', () => {
  it('ar: Latin digits and 24 h, as every date of the app', () => {
    const said = when('2026-12-10T20:30:00.000Z', 'ar');
    expect(said).toContain('21:30');
    expect(said).not.toMatch(/[\u0660-\u0669]|AM|PM|ص|م\b/);
  });
});
