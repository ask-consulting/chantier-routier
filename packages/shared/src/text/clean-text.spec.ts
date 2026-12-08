import { describe, expect, it } from 'vitest';
import { cleanImportedText } from './clean-text';

const char = (code: number) => String.fromCodePoint(code);

describe('a text read from a file, cleaned', () => {
  it('turns breaks into one space, takes out the hidden marks, and says when it did', () => {
    expect(cleanImportedText(`  Déblai${char(0x2028)}en  ${char(0x200f)}masse\t`)).toEqual({ text: 'Déblai en masse', cleaned: true });
    expect(cleanImportedText(`${char(0x061c)}طريق${char(0x0007)}`)).toEqual({ text: 'طريق', cleaned: true });
  });

  it('only trims a text with nothing hidden', () => {
    expect(cleanImportedText('  Lot  2 ')).toEqual({ text: 'Lot 2', cleaned: false });
  });
});
