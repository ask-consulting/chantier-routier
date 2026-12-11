import { formatAmount, initialsOf, parseAmount, percent, relativeTime, toneFor } from './format';
import { dt } from '@/test/money';
import { toggled } from './sets';

describe('initialsOf', () => {
  it('takes two letters at most, and nothing from nothing', () => {
    expect(initialsOf('Karim Ben Salah')).toBe('KB');
    expect(initialsOf('Chantia')).toBe('C');
    expect(initialsOf('  ')).toBe('');
  });
});

describe('toneFor', () => {
  it('is stable for a name, spread over several tones, never red', () => {
    expect(toneFor('rr117')).toBe(toneFor('rr117'));
    const tones = new Set(Array.from({ length: 40 }, (_, i) => toneFor(`w-${i}`)));
    expect(tones.size).toBeGreaterThan(1);
    expect(tones.has('danger')).toBe(false);
  });
});

describe('relativeTime', () => {
  it('speaks in minutes, hours, then days, and never in the future', () => {
    expect(relativeTime(0)).toBe("à l'instant");
    expect(relativeTime(12)).toBe('il y a 12\u00a0min');
    expect(relativeTime(120)).toBe('il y a 2\u00a0h');
    expect(relativeTime(24 * 60)).toBe('hier');
    expect(relativeTime(3 * 24 * 60)).toBe('il y a 3\u00a0j');
    expect(relativeTime(-5)).toBe("à l'instant");
  });

  // What an Android phone runs: Hermes has no Intl.RelativeTimeFormat.
  it('works without Intl, as on Android', () => {
    const intl = globalThis.Intl;
    // @ts-expect-error — removing Intl to stand in for Hermes.
    delete globalThis.Intl;
    try {
      expect(relativeTime(120)).toBe('il y a 2\u00a0h');
      expect(formatAmount(184_500_000)).toBe(dt('184 500,000 DT'));
    } finally {
      globalThis.Intl = intl;
    }
  });
});

describe('percent', () => {
  it('rounds, caps at 100, and gives 0 without a whole', () => {
    expect(percent(120, 200)).toBe(60);
    expect(percent(250, 200)).toBe(100);
    expect(percent(1, 0)).toBe(0);
  });
});

describe('amounts', () => {
  it('reads dinars as typed, into millimes', () => {
    expect(parseAmount('350,5')).toBe(350_500);
    expect(parseAmount('1 250.750')).toBe(1_250_750);
    expect(parseAmount('0')).toBeNull();
    expect(parseAmount('abc')).toBeNull();
  });

  it('writes millimes as dinars', () => {
    expect(formatAmount(184_500_000)).toBe(dt('184 500,000 DT'));
    expect(formatAmount(350_500)).toBe(dt('350,500 DT'));
    expect(formatAmount(-1_500_000)).toBe(dt('-1 500,000 DT'));
    // Spelled out once, char by char: the helper itself cannot drift.
    expect(formatAmount(1_234_567, 'ar')).toBe('\u2068\u20661\u202f234,567\u2069\u00a0\u062f.\u062a\u2069');
  });
});

describe('toggled', () => {
  it('adds or removes, and leaves the input alone', () => {
    const start = new Set(['a']);
    expect([...toggled(start, 'b')]).toEqual(['a', 'b']);
    expect([...toggled(start, 'a')]).toEqual([]);
    expect([...start]).toEqual(['a']);
  });
});
