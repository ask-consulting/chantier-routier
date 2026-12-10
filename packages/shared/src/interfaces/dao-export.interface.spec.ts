import { describe, expect, it } from 'vitest';
import { csvTextCell, DAO_EXPORT_COLUMNS, DAO_EXPORT_CSV, DAO_EXPORT_PRICE_COLUMNS } from './dao-export.interface';

describe('a text cell of the CSV', () => {
  it.each([
    ['=HYPERLINK("x")', `"'=HYPERLINK(""x"")"`],
    ['+216 71 000 000', "'+216 71 000 000"],
    ['-5', "'-5"],
    ['@SUM(A1)', "'@SUM(A1)"],
    ['\tTab', "'\tTab"],
    ['\rCR', `"'\rCR"`],
  ])('neutralizes a formula’s start: %j', (text, cell) => {
    expect(csvTextCell(text)).toBe(cell);
  });

  it.each([
    ['Déblai en terrain meuble', 'Déblai en terrain meuble'],
    ['Béton; dosé à 350', '"Béton; dosé à 350"'],
    ['Buse « 600 » "type A"', '"Buse « 600 » ""type A"""'],
    ['Deux\nlignes', '"Deux\nlignes"'],
    ['طريق', 'طريق'],
    ['', ''],
    ['1=1', '1=1'],
  ])('quotes only what must be: %j', (text, cell) => {
    expect(csvTextCell(text)).toBe(cell);
  });
});

describe('the CSV’s form', () => {
  it('has fixed columns, prices after them, as a French Excel opens it', () => {
    expect([...DAO_EXPORT_COLUMNS, ...DAO_EXPORT_PRICE_COLUMNS]).toEqual(['chapitre', 'numero', 'designation', 'unite', 'quantite', 'prix_unitaire', 'montant']);
    expect([...DAO_EXPORT_CSV.bom].map((char) => char.codePointAt(0))).toEqual([0xfeff]);
    expect(DAO_EXPORT_CSV).toMatchObject({ separator: ';', decimal: ',', lineEnd: '\r\n' });
  });
});
