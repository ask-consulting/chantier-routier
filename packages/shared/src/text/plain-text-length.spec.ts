import { describe, expect, it } from 'vitest';
import { fitPlainText, plainTextLength } from './plain-text-length';

const ROCKET = '\u{1F680}';
const HEART = '\u2764\uFE0F';

describe('the length of a plain text, as its bounds count it', () => {
  it('counts a surrogate pair once, and a character with its presentation selector once', () => {
    expect(plainTextLength('RN7')).toBe(3);
    expect(plainTextLength(`a${ROCKET}`)).toBe(2);
    expect(`a${ROCKET}`.length).toBe(3);
    expect(plainTextLength(`a${HEART}`)).toBe(2);
    expect(plainTextLength('طريق')).toBe(4);
  });
});

describe('a plain text cut to its bound', () => {
  it('keeps what fits, whole, and leaves a shorter text as it is but its end', () => {
    expect(fitPlainText('Route RN7  ', 200)).toBe('Route RN7');
    expect(fitPlainText('abcdef', 3)).toBe('abc');
  });

  it('never cuts inside a pair, nor parts a selector from its character', () => {
    const name = `${'a'.repeat(199)}${ROCKET}${ROCKET}`;
    const cut = fitPlainText(name, 200);
    expect(cut).toBe(`${'a'.repeat(199)}${ROCKET}`);
    expect(plainTextLength(cut)).toBe(200);
    expect(cut.length).toBe(201);
    expect(fitPlainText(`${'a'.repeat(199)}${HEART}b`, 200)).toBe(`${'a'.repeat(199)}${HEART}`);
  });

  it('ends its cut trimmed: a space at the bound is not kept', () => {
    expect(fitPlainText(`${'a'.repeat(199)} b`, 200)).toBe('a'.repeat(199));
  });
});
