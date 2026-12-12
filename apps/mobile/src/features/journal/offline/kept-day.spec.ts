import AsyncStorage from '@react-native-async-storage/async-storage';
import { JournalEntryKind, JournalWeather, type IJournalDay } from '@chantia/shared';
import { forgetAccount, keep, MAX_AGE_MS, reopen } from '@/shared/offline/device-store';
import { isKeptDay, keepDay, keptOf, readDay } from './kept-day';

const DAY: IJournalDay = {
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  date: '2026-12-05',
  version: 2,
  weather: JournalWeather.RAIN,
  badWeatherDay: true,
  badWeatherReason: 'Pluie',
  facts: { present: 12, absent: 2, notRecorded: 1, attendanceValidated: true, equipment: 3, deliveries: [{ id: 'd1', reference: 'BL-204' }] },
  entries: [
    {
      id: 'e1',
      date: '2026-12-05',
      kind: JournalEntryKind.INCIDENT,
      text: 'Canalisation touchée.',
      taskId: 't1',
      taskLabel: 'Terrassement',
      taskDropped: false,
      photos: [{ fileId: 'f1', url: 'https://files.test/f1?sig=secret', expiresAt: '2026-12-05T18:00:00.000Z' }],
      correctsEntryId: null,
      authorId: 'u2',
      authorLabel: 'Karim T.',
      notedAt: '2026-12-05T08:10:00.000Z',
      clockAdjusted: false,
      receivedAt: '2026-12-05T08:10:05.000Z',
      late: false,
      withdrawnAt: null,
      withdrawnByLabel: null,
      withdrawnReason: null,
    },
  ],
  closedAt: '2026-12-05T16:30:00.000Z',
  closedByLabel: 'Amel B.',
};

beforeEach(async () => {
  await AsyncStorage.clear();
  reopen('u1');
});

describe('a day’s page kept on the phone', () => {
  it('holds the facts, the notes and the closing only — no photo link, no weather, no one’s id', async () => {
    await keepDay('u1', '00000000-0000-4000-8000-0000000007a7', DAY);
    const raw = JSON.stringify(await AsyncStorage.getItem('chantia.device.u1.journal.day.00000000-0000-4000-8000-0000000007a7'));
    for (const left of ['sig=secret', 'files.test', 'Pluie', 'rain', 'u2', 't1', 'Amel B.', 'receivedAt', 'version']) {
      expect(raw).not.toContain(left);
    }
    const kept = await readDay('u1', '00000000-0000-4000-8000-0000000007a7', '2026-12-05');
    expect(kept?.day).toEqual(keptOf(DAY));
    expect(kept?.day.entries[0]).toEqual(expect.objectContaining({ text: 'Canalisation touchée.', authorLabel: 'Karim T.', taskLabel: 'Terrassement' }));
    expect(kept?.day.closedAt).toBe('2026-12-05T16:30:00.000Z');
  });

  it('is read back only as this app writes it: a photo, a field more, a made-up kind — not shown', () => {
    const kept = keptOf(DAY);
    expect(isKeptDay(kept)).toBe(true);
    expect(isKeptDay({ ...kept, weather: 'rain' })).toBe(false);
    expect(isKeptDay({ ...kept, entries: [{ ...kept.entries[0], photos: [] }] })).toBe(false);
    expect(isKeptDay({ ...kept, entries: [{ ...kept.entries[0], kind: 'gossip' }] })).toBe(false);
    expect(isKeptDay({ ...kept, entries: [{ ...kept.entries[0], text: '   ' }] })).toBe(false);
    expect(isKeptDay({ ...kept, facts: { ...kept.facts, present: -1 } })).toBe(false);
    expect(isKeptDay({ ...kept, facts: { ...kept.facts, deliveries: [{ id: 'd1', reference: 'BL', amount: 5 }] } })).toBe(false);
    expect(isKeptDay({ ...kept, date: 'hier' })).toBe(false);
    // Instants as the API writes them, ISO in UTC to the millisecond: no other spelling, no made-up day.
    expect(isKeptDay({ ...kept, closedAt: '2026-12-05' })).toBe(false);
    expect(isKeptDay({ ...kept, closedAt: '2026-12-05T17:30:00+01:00' })).toBe(false);
    expect(isKeptDay({ ...kept, closedAt: '2026-02-30T16:30:00.000Z' })).toBe(false);
    expect(isKeptDay({ ...kept, entries: [{ ...kept.entries[0], notedAt: 'Sat Dec 05 2026' }] })).toBe(false);
  });

  it('is that day’s only, seven days at most, for its own account, and gone with it', async () => {
    const now = Date.now();
    await keepDay('u1', '00000000-0000-4000-8000-0000000007a7', DAY);
    expect(await readDay('u1', '00000000-0000-4000-8000-0000000007a7', '2026-12-06')).toBeNull();
    expect(await readDay('u2', '00000000-0000-4000-8000-0000000007a7', '2026-12-05')).toBeNull();
    expect(await readDay('u1', '../x', '2026-12-05')).toBeNull();
    await keep('u1', 'journal.day.00000000-0000-4000-8000-0000000007b1', keptOf(DAY), now - MAX_AGE_MS - 1);
    expect(await readDay('u1', '00000000-0000-4000-8000-0000000007b1', '2026-12-05')).toBeNull();
    await forgetAccount('u1');
    expect(await readDay('u1', '00000000-0000-4000-8000-0000000007a7', '2026-12-05')).toBeNull();
  });
});
