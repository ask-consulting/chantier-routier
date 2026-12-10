import { describe, expect, it } from 'vitest';
import { cleanedTexts } from './read-text';

const char = (code: number) => String.fromCodePoint(code);

describe('the text a reading process gives back, cleaned before anything uses it', () => {
  it('keeps letters, tab and new line, and takes out what is unseen or turns text around', () => {
    const unseen = [0x01, 0x0d, 0x1f, 0x7f, 0x85, 0x9f, 0x61c, 0x200b, 0x200d, 0x200e, 0x2028, 0x2029, 0x202e, 0x2066, 0xfeff, 0xad, 0x180e, 0x2060, 0x2064, 0xfff9, 0xfffb, 0xe0000, 0xe0041, 0xe007f];
    expect(cleanedTexts([`Lot${unseen.map(char).join('')} 2\tKm\n3 é ع`])).toEqual(['Lot 2\tKm\n3 é ع']);
  });

  it('says a surrogate left alone as U+FFFD, and keeps a pair', () => {
    expect(cleanedTexts(['a\ud800b', 'c\udc00', 'd\ud83d\ude00'])).toEqual(['a\ufffdb', 'c\ufffd', 'd\ud83d\ude00']);
  });

  it('refuses a text that holds a NUL', () => {
    expect(cleanedTexts(['a', `b${char(0)}c`])).toBeNull();
  });
});
