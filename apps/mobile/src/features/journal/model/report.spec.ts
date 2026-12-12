import { JournalEntryKind, JournalWeather, Locale, type IJournalDay, type IJournalEntry } from '@chantia/shared';
import { reportFacts, reportNotes, reportText } from './report';

const entry = (more: Partial<IJournalEntry>): IJournalEntry => ({
  id: 'e1',
  date: '2026-12-05',
  kind: JournalEntryKind.WORK_DONE,
  text: 'Couche de base, 120 m.',
  taskId: 't1',
  taskLabel: 'TACHE-SECRETE',
  taskDropped: false,
  photos: [{ fileId: 'f1', url: 'https://files.test/LIEN', expiresAt: '2026-12-05T18:00:00.000Z' }],
  correctsEntryId: null,
  authorId: 'AUTEUR-ID',
  authorLabel: 'AUTEUR Karim',
  notedAt: '2026-12-05T08:10:00.000Z',
  clockAdjusted: false,
  receivedAt: '2026-12-05T08:10:05.000Z',
  late: false,
  withdrawnAt: null,
  withdrawnByLabel: null,
  withdrawnReason: null,
  ...more,
});
const DAY: IJournalDay = {
  worksiteId: 'SITE-ID',
  date: '2026-12-05',
  version: 1,
  weather: JournalWeather.RAIN,
  badWeatherDay: true,
  badWeatherReason: 'MOTIF pluie',
  facts: { present: 12, absent: 77, notRecorded: 88, attendanceValidated: true, equipment: 3, deliveries: [{ id: 'LIVRAISON-ID', reference: 'BL-REFERENCE' }] },
  entries: [
    entry({}),
    entry({ id: 'e2', kind: JournalEntryKind.INCIDENT, text: 'INCIDENT canalisation' }),
    entry({ id: 'e3', kind: JournalEntryKind.VISIT, text: 'VISITE du client' }),
    entry({ id: 'e4', kind: JournalEntryKind.NOTE, text: 'REMARQUE sur Zied' }),
    entry({ id: 'e5', text: 'RETIREE', withdrawnAt: '2026-12-05T10:00:00.000Z', withdrawnByLabel: 'RETIREE-PAR', withdrawnReason: 'RETIREE-POURQUOI' }),
    entry({ id: 'e6', text: 'Plutôt 110 m.', correctsEntryId: 'e1' }),
  ],
  closedAt: '2026-12-05T16:30:00.000Z',
  closedByLabel: 'CLOS-PAR Amel',
};

it('says, every note offered ticked, exactly this — and nothing else the page holds', () => {
  expect(reportText(reportFacts(DAY, 'RN7 nord'), reportNotes(DAY), Locale.FRENCH)).toBe(
    ['RN7 nord', 'samedi 5 décembre 2026', '', 'Météo : Pluie', 'Présents : 12', 'Engins sur le chantier : 3', 'Livraisons reçues : 1', '', 'Travaux réalisés :', '- Couche de base, 120 m.', '- Plutôt 110 m.'].join('\n'),
  );
});

it('offers the work done only, not withdrawn — one corrected since, said so', () => {
  expect(reportNotes(DAY)).toEqual([
    { id: 'e1', text: 'Couche de base, 120 m.', corrected: true },
    { id: 'e6', text: 'Plutôt 110 m.', corrected: false },
  ]);
  // A correction withdrawn corrects nothing.
  expect(reportNotes({ ...DAY, entries: [entry({}), entry({ id: 'e6', correctsEntryId: 'e1', withdrawnAt: '2026-12-05T10:00:00.000Z' })] })).toEqual([{ id: 'e1', text: 'Couche de base, 120 m.', corrected: false }]);
});

it('leaves out what is not known or is none: no weather, a roll call not validated, no machine, no delivery', () => {
  const bare = { ...DAY, weather: null, facts: { ...DAY.facts, attendanceValidated: false, equipment: 0, deliveries: [] } };
  expect(reportText(reportFacts(bare, 'RN7 nord'), [], Locale.FRENCH)).toBe('RN7 nord\nsamedi 5 décembre 2026');
});

it('speaks the language chosen for who reads it, the notes as they were written', () => {
  const said = reportText(reportFacts(DAY, 'RN7 nord'), reportNotes(DAY).slice(0, 1), Locale.ARABIC);
  expect(said).toContain('الطقس: مطر');
  expect(said).toContain('الحاضرين: 12');
  expect(said).toContain('الخدمة اللي تعملت:\n- Couche de base, 120 m.');
  expect(said).not.toMatch(/Météo|Présents/);
});
