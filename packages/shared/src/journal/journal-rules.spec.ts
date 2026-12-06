import { describe, expect, it } from 'vitest';
import { JOURNAL_ERRORS } from '../interfaces/journal.interface';
import { JOURNAL_PHOTOS_MAX, JOURNAL_RANGE_MAX_DAYS, JOURNAL_REASON_MAX, JOURNAL_TEXT_MAX } from './journal-rules';

describe('the journal contract', () => {
  it('holds the bounds docs/19 settled', () => {
    expect({ JOURNAL_TEXT_MAX, JOURNAL_REASON_MAX, JOURNAL_PHOTOS_MAX, JOURNAL_RANGE_MAX_DAYS }).toEqual({
      JOURNAL_TEXT_MAX: 2_000,
      JOURNAL_REASON_MAX: 500,
      JOURNAL_PHOTOS_MAX: 6,
      JOURNAL_RANGE_MAX_DAYS: 31,
    });
  });

  it('names each refusal by its own message key — the journal’s own, but for the form’s shared one', () => {
    const codes = Object.values(JOURNAL_ERRORS);
    expect(new Set(codes).size).toBe(codes.length);
    for (const [name, code] of Object.entries(JOURNAL_ERRORS)) {
      expect(code).toBe(name === 'invalid' ? 'form.errors.invalid' : `journal.errors.${name}`);
    }
  });
});
