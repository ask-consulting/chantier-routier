import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { cleanImportedText } from './clean-imported-text';
import { PlainText } from './plain-text';

/** The hidden characters a spreadsheet's cell may hold, built from their code points. */
const char = (code: number) => String.fromCodePoint(code);
const RLM = char(0x200f);
const ALM = char(0x061c);
const RLO = char(0x202e);
const PDF = char(0x202c);
const FSI = char(0x2068);
const PDI = char(0x2069);
const LS = char(0x2028);
const NUL = char(0x0000);
const BEL = char(0x0007);

class Label {
  @PlainText({ max: 500, required: true })
  label!: string;
}
const passesPlainText = (label: string) => validateSync(plainToInstance(Label, { label })).length === 0;

describe('a text read from a spreadsheet', () => {
  it('turns line breaks and tabs into one space, and says it was cleaned', () => {
    expect(cleanImportedText('Grave concassée\n0/31,5\r\nmise en œuvre')).toEqual({ text: 'Grave concassée 0/31,5 mise en œuvre', cleaned: true });
    expect(cleanImportedText(`Couche\tde${LS}base`)).toEqual({ text: 'Couche de base', cleaned: true });
  });

  it('takes out the marks that turn text around, rather than refusing the Arabic label', () => {
    expect(cleanImportedText(`${RLM}طبقة أساس${RLM} (0/31,5)`)).toEqual({ text: 'طبقة أساس (0/31,5)', cleaned: true });
    expect(cleanImportedText(`Enrobé${ALM} ${FSI}BB 0/10${PDI} ${RLO}tseT${PDF}`)).toEqual({ text: 'Enrobé BB 0/10 tseT', cleaned: true });
    expect(cleanImportedText(`Regard${NUL}${BEL}`)).toEqual({ text: 'Regard', cleaned: true });
  });

  it('leaves a clean text as it is — spaces in a row or at the ends are tidied, not counted', () => {
    expect(cleanImportedText('Enrobé')).toEqual({ text: 'Enrobé', cleaned: false });
    expect(cleanImportedText('  Grave   concassée  ')).toEqual({ text: 'Grave concassée', cleaned: false });
    expect(cleanImportedText('بيتون مسلّح « B25 »')).toEqual({ text: 'بيتون مسلّح « B25 »', cleaned: false });
  });

  it('always gives what PlainText accepts on one line', () => {
    const nasty = [`a\n${RLO}b${PDF}`, `${RLM}${ALM}x${LS}y${NUL}`, `\t${FSI}z${PDI}\r\n`, `w${char(0x2029)}${char(0x202a)}v`];
    for (const raw of nasty) {
      expect(passesPlainText(raw)).toBe(false);
      expect(passesPlainText(cleanImportedText(raw).text)).toBe(true);
    }
  });
});
