import { describe, expect, it } from 'vitest';
import { attemptFor, cutTo, WORKSITE_CODE_MAX, WORKSITE_NAME_MAX } from './validate';

describe('the validation form’s model', () => {
  it('cuts a name by code point, never inside a surrogate pair, then without a trailing space', () => {
    const astral = '𝐑'; // one code point, two UTF-16 units
    const name = astral.repeat(WORKSITE_NAME_MAX + 10);
    const cut = cutTo(name, WORKSITE_NAME_MAX);
    expect(Array.from(cut)).toHaveLength(WORKSITE_NAME_MAX);
    expect(cut.endsWith(astral)).toBe(true);
    expect(cutTo(`${'a'.repeat(WORKSITE_CODE_MAX - 1)} bcd`, WORKSITE_CODE_MAX)).toBe('a'.repeat(WORKSITE_CODE_MAX - 1));
    expect(cutTo('  RN7  ', WORKSITE_CODE_MAX)).toBe('RN7');
    // A character and its presentation selector count once, and stay together.
    const heart = '\u2764\uFE0F';
    const hearts = cutTo(`${'a'.repeat(WORKSITE_CODE_MAX - 1)}${heart}${heart}`, WORKSITE_CODE_MAX);
    expect(hearts).toBe(`${'a'.repeat(WORKSITE_CODE_MAX - 1)}${heart}`);
  });

  it('makes a text read from the tender one line before its cut: breaks, tabs, runs of spaces, marks', () => {
    expect(cutTo('Route\r\nRN7\u2028lot\t2  nord\u200F', WORKSITE_NAME_MAX)).toBe('Route RN7 lot 2 nord');
    // Cut after: a break counted as one space, never as two units of the bound.
    expect(cutTo(`${'a'.repeat(WORKSITE_CODE_MAX - 2)}\r\nbc`, WORKSITE_CODE_MAX)).toBe(`${'a'.repeat(WORKSITE_CODE_MAX - 2)} b`);
  });

  it('keeps the key for the same body — after a cut — and draws a new one when the body changed', () => {
    const body = { version: 3, worksiteName: 'RN7', worksiteCode: 'AO-12', clientId: null };
    let drawn = 0;
    const draw = () => `key-${++drawn}`;
    const first = attemptFor(null, body, draw);
    expect(attemptFor(first, { ...body }, draw).requestId).toBe('key-1');
    expect(attemptFor(first, { ...body, worksiteCode: 'AO-13' }, draw).requestId).toBe('key-2');
  });
});
