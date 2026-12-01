import { describe, expect, it } from 'vitest';
import { formatAmount, initialsOf, parseAmount, percent, relativeTime, toneFor } from './format';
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
  // \s: Intl separates number and unit with a no-break space.
  it('speaks in minutes, hours, then days, and never in the future', () => {
    expect(relativeTime(12)).toMatch(/12\smin/);
    expect(relativeTime(120)).toMatch(/2\sh/);
    expect(relativeTime(24 * 60)).toBe('hier');
    expect(relativeTime(-5)).not.toMatch(/dans/);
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
    expect(formatAmount(184_500_000).replace(/\s/g, ' ')).toBe('184 500 DT');
    expect(formatAmount(350_500, 3).replace(/\s/g, ' ')).toBe('350,500 DT');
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
