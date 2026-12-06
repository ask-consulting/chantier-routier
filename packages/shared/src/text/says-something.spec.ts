import { describe, expect, it } from 'vitest';
import { saysSomething } from './says-something';

describe('a text that says something', () => {
  it('holds a letter or a digit that shows, in any script', () => {
    for (const text of ['Doublon', 'خطأ', '3', ' x ', 'x\u3164']) {
      expect(saysSomething(text)).toBe(true);
    }
  });

  it('is never only spaces, invisible marks, fillers or punctuation', () => {
    for (const text of ['', '   ', '\u200B', '\u3164', '\u115F\u1160', '\uFFA0', ' \u3164\u200B ', '-.!']) {
      expect(saysSomething(text)).toBe(false);
    }
  });
});
