import { describe, expect, it } from 'vitest';
import { JournalEntryKind, JournalWeather } from './journal.enums';
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_WEATHER_LABELS } from './journal.labels';

describe('the journal labels', () => {
  it('name every weather and every kind of note, in both languages', () => {
    for (const [values, labels] of [
      [Object.values(JournalWeather), JOURNAL_WEATHER_LABELS],
      [Object.values(JournalEntryKind), JOURNAL_ENTRY_KIND_LABELS],
    ] as const) {
      expect(Object.keys(labels).sort()).toEqual([...values].sort());
      for (const label of Object.values(labels)) {
        expect(label.fr.trim()).not.toBe('');
        expect(label.ar.trim()).not.toBe('');
        // The Arabic label is in Arabic letters, not a copy of the French one.
        expect(label.ar).toMatch(/\p{Script=Arabic}/u);
      }
    }
  });
});
