import { describe, expect, it } from 'vitest';
import { tellApart } from './tell-apart';

const one = (name: string, qualification: string | null = null) => ({ name, qualification });

describe('telling two workers of the same name apart', () => {
  it('says nothing more of a name no one else has, whatever their file says', () => {
    expect(tellApart([])).toEqual([]);
    expect(tellApart([one('Ali', 'Maçon'), one('Karim'), one('Aly', 'Maçon')])).toEqual([{}, {}, {}]);
  });

  it('says the trade of each of the same name, in the list’s order', () => {
    expect(tellApart([one('Ali', 'Maçon'), one('Karim', 'Grutier'), one('Ali', ' Ferrailleur ')])).toEqual([{ qualification: 'Maçon' }, {}, { qualification: 'Ferrailleur' }]);
  });

  it('takes a name as it reads: the case, the spaces, a mark that does not show, an accent in two pieces', () => {
    const marked = `Ali${String.fromCodePoint(0x200b)} Ben Salah`;
    const trades = (list: ReturnType<typeof one>[]) => tellApart(list).map(({ qualification }) => qualification);
    expect(trades([one('Ali Ben Salah', 'Maçon'), one('  ALI  ben salah ', 'Coffreur'), one(marked, 'Grutier')])).toEqual(['Maçon', 'Coffreur', 'Grutier']);
    expect(trades([one('Hédi'.normalize('NFC'), 'Maçon'), one('Hédi'.normalize('NFD'), 'Coffreur')])).toEqual(['Maçon', 'Coffreur']);
  });

  it('says by person whom the trade does not tell apart — the two of the same one, never the third', () => {
    expect(tellApart([one('Ali', 'Maçon'), one('Ali', 'Ferrailleur'), one('Ali', 'Maçon')])).toEqual([
      { qualification: 'Maçon', alike: true },
      { qualification: 'Ferrailleur' },
      { qualification: 'Maçon', alike: true },
    ]);
  });

  it('compares the trades as the names: the case and the spaces set aside', () => {
    expect(tellApart([one('Ali', 'Chef  d’équipe'), one('Ali', ' chef d’Équipe')])).toEqual([
      { qualification: 'Chef  d’équipe', alike: true },
      { qualification: 'chef d’Équipe', alike: true },
    ]);
  });

  it('says it of one with no trade on their file, not of the other, whose trade tells them', () => {
    expect(tellApart([one('Ali'), one('Ali', 'Maçon')])).toEqual([{ alike: true }, { qualification: 'Maçon' }]);
    expect(tellApart([one('Ali'), one('Ali', '  '), { name: 'Ali' }])).toEqual([{ alike: true }, { alike: true }, { alike: true }]);
  });
});
