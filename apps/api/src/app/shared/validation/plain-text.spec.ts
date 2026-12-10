import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CalendarDay } from './calendar-day';
import { PlainText } from './plain-text';
import { fitPlainText, plainTextLength } from '@chantia/shared';

class OneLine {
  @PlainText({ max: 20, required: true })
  text!: string;
}

class Lines {
  @PlainText({ max: 50, multiline: true })
  text!: string;
}

class Day {
  @CalendarDay()
  day!: string;
}

const passes = (type: new () => object, value: unknown) => validateSync(plainToInstance(type, value)).length === 0;

describe('PlainText', () => {
  it('counts its bound as shared’s plainTextLength does — what a screen cuts with fitPlainText always passes', () => {
    const samples = ['RN7', 'طريق', `a${'\u{1F680}'.repeat(19)}`, `a${'\u2764\uFE0F'.repeat(19)}`, `${'a'.repeat(19)}\u{1F680}`, `${'b'.repeat(20)}\u{1F680}`];
    for (const text of samples) {
      const fits = passes(OneLine, { text });
      expect(fits).toBe(plainTextLength(text) <= 20);
      expect(passes(OneLine, { text: fitPlainText(`${text}${text}`, 20) })).toBe(true);
    }
  });

  it('takes a text in Arabic or Latin letters, and refuses one only of spaces when required', () => {
    expect(passes(OneLine, { text: 'Béton B25 — دفعة' })).toBe(true);
    expect(passes(OneLine, { text: '   ' })).toBe(false);
    expect(passes(OneLine, { text: 'x'.repeat(21) })).toBe(false);
  });

  it('refuses what hides or turns the text around, on one line or several', () => {
    for (const hidden of ['\u0000', '\u0007', '\u001B', '\u007F', '\u0085', '\u061C', '\u200E', '\u200F', '\u2028', '\u2029', '\u202A', '\u202E', '\u2066', '\u2069']) {
      expect(passes(OneLine, { text: `a${hidden}b` })).toBe(false);
      expect(passes(Lines, { text: `a${hidden}b` })).toBe(false);
    }
  });

  it('keeps line breaks and tabs in a text over lines — never on one line', () => {
    for (const kept of ['\n', '\r\n', '\t']) {
      expect(passes(Lines, { text: `métré${kept}contradictoire` })).toBe(true);
      expect(passes(OneLine, { text: `a${kept}b` })).toBe(false);
    }
  });
});

describe('a required PlainText', () => {
  it('says something: a letter or a digit that shows, in any script', () => {
    for (const text of ['Doublon', 'خطأ', '3', ' x ']) {
      expect(passes(OneLine, { text })).toBe(true);
    }
  });

  it('is never only spaces, invisible marks, fillers or punctuation', () => {
    for (const text of ['', '   ', '\u200B', '\u3164', '\u115F\u1160', '\uFFA0', ' \u3164\u200B ', '-.!']) {
      expect(passes(OneLine, { text })).toBe(false);
    }
  });
});

describe('CalendarDay', () => {
  it('takes a day, or a time, between 2000 and 2100', () => {
    for (const day of ['2000-01-01', '2026-09-01', '2026-09-01T08:00:00Z', '2100-12-31']) {
      expect(passes(Day, { day })).toBe(true);
    }
  });

  it('refuses a year the business does not mean, and what is not a day', () => {
    for (const day of ['0000-01-01', '1999-12-31', '2101-01-01', '9999-12-31', '2026-02-30', 'demain', 20260901]) {
      expect(passes(Day, { day })).toBe(false);
    }
  });
});
