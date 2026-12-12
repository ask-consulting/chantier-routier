import AsyncStorage from '@react-native-async-storage/async-storage';
import { ApiError, JournalEntryKind } from '@chantia/shared';
import { NetworkError } from '@/shared/api/http-client';
import { forgetPhotosExcept, keepPhoto } from '@/shared/offline/photo-store';
import { files } from '@/test/file-system';
import { ar } from '@/shared/i18n/messages/ar';
import { fr } from '@/shared/i18n/messages/fr';
import { bodyOf, held, isQueuedNote, JOURNAL_REFUSALS, LOCAL_ERROR_TRIES, nextDue, outcomeOf, waiting, type QueuedNote } from './queue';
import { acknowledgeDropped, keepQueue, readQueue } from './storage';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 9);
const K = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const note = (more: Partial<QueuedNote> = {}): QueuedNote => ({
  key: K(1),
  worksiteId: '00000000-0000-4000-8000-0000000007a7',
  date: '2026-12-07',
  kind: JournalEntryKind.WORK_DONE,
  text: 'Couche de base posée, 120 m.',
  taskId: null,
  photos: [],
  notedAt: '2026-12-07T08:30:00.000Z',
  queuedAt: NOW,
  attempts: 0,
  nextTryAt: NOW,
  ...more,
});
const fields = (...codes: { field: string; code: string }[]) => codes.map((one) => ({ ...one, message: 'x' }));

beforeEach(async () => {
  files.clear();
  await AsyncStorage.clear();
});

describe('a queued note', () => {
  it('is read back only as this app writes it', () => {
    expect(isQueuedNote(note())).toBe(true);
    expect(isQueuedNote(note({ photos: [{ id: K(2), fileId: 'f-1' }, { id: K(3), lost: true }], resent: 2, refused: 'journal.errors.clientIdTaken' }))).toBe(true);
    for (const bad of [
      { key: 'k-1' },
      { kind: 'gossip' },
      { text: '   ' },
      { text: '\u200B\u3164' },
      { text: 'x'.repeat(2_001) },
      { date: 'hier' },
      { notedAt: 'ce matin' },
      // Strictly as toISOString writes it: no looser date, no impossible one.
      { notedAt: '2026-12-07 08:30' },
      { notedAt: '2026-12-07T08:30:00Z' },
      { notedAt: '2026-02-30T08:30:00.000Z' },
      { notedAt: 'Mon, 07 Dec 2026 08:30:00 GMT' },
      { resent: -1 },
      { taskId: '../x' },
      { photos: [{ id: '../x' }] },
      { photos: [{ id: K(2), lost: false }] },
      { photos: [{ id: K(2), rejected: 'yes' }] },
      { photos: [{ id: K(2), uri: 'file:///x' }] },
      { photos: Array.from({ length: 7 }, (_, at) => ({ id: K(10 + at) })) },
      { refused: 'Texte libre' },
      { amount: 5 },
    ]) {
      expect(isQueuedNote({ ...note(), ...bad })).toBe(false);
    }
    expect(isQueuedNote(null)).toBe(false);
  });

  it('is sent under its key with the photos sent; one held for a lost photo waits for the person', () => {
    expect(bodyOf(note(), ['f-1'])).toEqual({ clientId: K(1), kind: 'work_done', text: 'Couche de base posée, 120 m.', taskId: null, photoFileIds: ['f-1'], notedAt: '2026-12-07T08:30:00.000Z' });
    const queue = [note({ key: K(1), refused: 'journal.errors.notYours' }), note({ key: K(2), photos: [{ id: K(9), lost: true }] }), note({ key: K(3), attempts: 1, nextTryAt: NOW + 1 }), note({ key: K(4) })];
    expect(held(queue[1]!)).toBe(true);
    expect(held(note({ photos: [{ id: K(9), rejected: true }] }))).toBe(true);
    expect(nextDue(queue, NOW)?.key).toBe(K(4));
    expect(waiting(queue).map((one) => one.key)).toEqual([K(2), K(3), K(4)]);
  });

  it('is retried, kept for the account, its photos sent again, or refused in its own words', () => {
    expect(outcomeOf(new NetworkError(false), 50)).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(503, 'x'), 0)).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(429, 'x'), 0)).toEqual({ kind: 'retry' });
    expect(outcomeOf(new ApiError(401, 'x'), 0)).toEqual({ kind: 'session' });
    expect(outcomeOf(new ApiError(400, 'x', fields({ field: 'photoFileIds', code: 'journal.errors.photoGone' })), 0)).toEqual({ kind: 'resendPhotos' });
    // Answered after the clientId was checked (docs/19, rule 1): another note's file, never this one recorded — its photos go again.
    expect(outcomeOf(new ApiError(409, 'x', fields({ field: 'photoFileIds', code: 'journal.errors.photoTaken' })), 0)).toEqual({ kind: 'resendPhotos' });
    expect(outcomeOf(new ApiError(409, 'x', fields({ field: 'clientId', code: 'journal.errors.clientIdTaken' })), 0)).toEqual({ kind: 'refused', reason: 'journal.errors.clientIdTaken' });
    expect(outcomeOf(new ApiError(400, 'x', fields({ field: 'date', code: 'journal.errors.inFuture' })), 0)).toEqual({ kind: 'refused', reason: 'journal.errors.inFuture' });
    expect(outcomeOf(new ApiError(403, 'x'), 0)).toEqual({ kind: 'refused', reason: 'journal.errors.notYours' });
  });

  it('has words for every refusal a row may carry, in French and in Arabic', () => {
    for (const reason of JOURNAL_REFUSALS) {
      const key = reason.replace('journal.errors.', '') as keyof typeof fr.journal.errors;
      expect(fr.journal.errors[key]).toEqual(expect.any(String));
      expect(ar.journal.errors[key]).toEqual(expect.any(String));
    }
  });

  it('tries an error of the app itself a few times, then says it', () => {
    expect(outcomeOf(new TypeError('x'), LOCAL_ERROR_TRIES - 2)).toEqual({ kind: 'retry' });
    expect(outcomeOf(new TypeError('x'), LOCAL_ERROR_TRIES - 1)).toEqual({ kind: 'refused', reason: 'journal.errors.app' });
  });
});

describe('the notes on the phone', () => {
  it('gives up what waited past seven days, its photos with it, counted once until read — a refused one was said already', async () => {
    for (const name of ['old', 'new', 'stray']) {
      files.set(`file:///${name}.jpg`, { modificationTime: NOW });
    }
    await keepPhoto('u1', K(21), 'file:///old.jpg', 'journal');
    await keepPhoto('u1', K(22), 'file:///new.jpg', 'journal');
    await keepPhoto('u1', K(23), 'file:///stray.jpg', 'journal');
    await keepQueue(
      'u1',
      [note({ key: K(8), queuedAt: NOW - 8 * DAY, photos: [{ id: K(21) }] }), note({ key: K(7), queuedAt: NOW - 8 * DAY, refused: 'journal.errors.notYours' }), note({ key: K(9), photos: [{ id: K(22) }] })],
      NOW,
    );

    const read = await readQueue('u1', NOW);
    expect(read.queue.map((one) => one.key)).toEqual([K(9)]);
    expect(read.dropped).toBe(1);
    expect([...files.keys()]).toEqual([`file:///caches/chantia-photos/u1/journal-${K(22)}.jpg`]);
    await keepQueue('u1', [note({ key: K(8), queuedAt: NOW - 9 * DAY })], NOW);
    expect((await readQueue('u1', NOW)).dropped).toBe(1);

    await acknowledgeDropped('u1');
    expect((await readQueue('u1', NOW)).dropped).toBe(0);
  });

  it('keeps the journal’s photos to its shelf: tidying the receptions or the receipts leaves them', async () => {
    files.set('file:///j.jpg', { modificationTime: NOW });
    await keepPhoto('u1', K(31), 'file:///j.jpg', 'journal');
    expect(forgetPhotosExcept('u1', new Set())).toEqual([]);
    expect(forgetPhotosExcept('u1', new Set(), 'expenses')).toEqual([]);
    expect(files.size).toBe(1);
  });
});
