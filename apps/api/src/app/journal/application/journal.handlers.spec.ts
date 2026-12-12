import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JournalEntryKind } from '@chantia/shared';
import { JournalPhotoTakenException } from '../domain/journal.exceptions';
import type { JournalEntryRow, JournalPort } from '../domain/journal.port';
import { requestDigest, tunisDay } from '../domain/journal-rules';
import { RecordJournalEntryHandler } from './journal.handlers';
import { RecordJournalEntryCommand } from './journal.messages';

const ORG = '11111111-1111-4111-8111-111111111111';
const WS = '33333333-3333-4333-8333-333333333333';
const USER = '22222222-2222-4222-8222-222222222222';

const journal = {
  findByClientId: vi.fn(),
  taskOnWorksite: vi.fn(),
  photoFiles: vi.fn(),
  entryOnDay: vi.fn(),
  createEntry: vi.fn(),
} satisfies Partial<Record<keyof JournalPort, unknown>>;
const files = { signedLink: vi.fn(async (fileId: string) => ({ url: `https://files.test/${fileId}`, expiresAt: 'x' })) };
const accounts = { activeNames: vi.fn(async (ids: readonly string[]) => ids.map((id) => ({ id, firstName: 'Test', lastName: '1' }))) };
const handler = new RecordJournalEntryHandler(journal as never, files as never, accounts as never);

const row = { id: 'e', photoFileIds: [] } as unknown as JournalEntryRow;

describe('taking a note', () => {
  beforeEach(() => vi.clearAllMocks());

  it('gives a note sent again back before looking at anything else — even a day still to come', async () => {
    const date = '2999-01-01';
    const data = { kind: JournalEntryKind.NOTE, text: 'x', notedAt: '2026-12-05T08:00:00.000Z', clientId: 'k', taskId: 't', photoFileIds: ['p'], correctsEntryId: 'c' };
    const digest = requestDigest({ date, kind: data.kind, text: 'x', taskId: 't', photoFileIds: ['p'], correctsEntryId: 'c', notedAt: data.notedAt });
    journal.findByClientId.mockResolvedValue({ entry: row, worksiteId: WS, authorId: USER, requestDigest: digest });

    await expect(handler.execute(new RecordJournalEntryCommand(ORG, WS, USER, date, data))).resolves.toMatchObject({ replayed: true, entry: { id: 'e' } });
    for (const other of [journal.taskOnWorksite, journal.photoFiles, journal.entryOnDay, journal.createEntry]) {
      expect(other).not.toHaveBeenCalled();
    }
  });

  it('gives back the note another request just wrote with the same photo, under the same key', async () => {
    const date = tunisDay(new Date());
    const data = { kind: JournalEntryKind.NOTE, text: 'x', notedAt: new Date().toISOString(), clientId: 'k', photoFileIds: ['p'] };
    const digest = requestDigest({ date, kind: data.kind, text: 'x', taskId: null, photoFileIds: ['p'], correctsEntryId: null, notedAt: data.notedAt });
    journal.findByClientId.mockResolvedValueOnce(null).mockResolvedValueOnce({ entry: row, worksiteId: WS, authorId: USER, requestDigest: digest });
    journal.photoFiles.mockResolvedValue([{ id: 'p', taken: true }]);

    await expect(handler.execute(new RecordJournalEntryCommand(ORG, WS, USER, date, data))).resolves.toMatchObject({ replayed: true, entry: { id: 'e' } });
    expect(journal.createEntry).not.toHaveBeenCalled();
  });

  it('refuses a photo another note holds before writing anything', async () => {
    journal.findByClientId.mockResolvedValue(null);
    journal.photoFiles.mockResolvedValue([{ id: 'p', taken: true }]);
    const data = { kind: JournalEntryKind.NOTE, text: 'x', notedAt: new Date().toISOString(), photoFileIds: ['p'] };

    await expect(handler.execute(new RecordJournalEntryCommand(ORG, WS, USER, tunisDay(new Date()), data))).rejects.toBeInstanceOf(JournalPhotoTakenException);
    expect(journal.createEntry).not.toHaveBeenCalled();
  });
});
