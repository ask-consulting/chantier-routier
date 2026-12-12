import { saidApart, workerLabel, worksiteLabels } from './same-names';

const t = (key: string, values?: Record<string, string>) => `${key}(${values?.who ?? ''})`;

describe('two of the same name, in a list to choose from', () => {
  it('a worker: the name alone, with the trade, and said alike', () => {
    expect(workerLabel('Ali', {}, t)).toBe('Ali');
    expect(workerLabel('Ali', { qualification: 'Maçon' }, t)).toBe('\u2068Ali\u2069 · \u2068Maçon\u2069');
    expect(workerLabel('Ali', { alike: true }, t)).toBe('sameName.alike(\u2068Ali\u2069)');
  });

  it('keeps of the API what tells them apart, and nothing else', () => {
    expect(saidApart({ qualification: 'Maçon', alike: true, rate: 1 } as never)).toEqual({ qualification: 'Maçon', alike: true });
    expect(saidApart({ qualification: null, alike: false } as never)).toEqual({});
  });

  it('worksites: the code of those of the same name only, in the list’s order', () => {
    expect(worksiteLabels([{ name: 'Villa', code: 'V1' }, { name: 'RN7', code: 'RN7' }, { name: ' villa', code: 'V2' }])).toEqual(['\u2068Villa\u2069 · \u2068V1\u2069', 'RN7', '\u2068 villa\u2069 · \u2068V2\u2069']);
  });
});
