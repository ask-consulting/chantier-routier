import { cleanup, fireEvent, screen } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JOURNAL_ERRORS, JournalEntryKind, STORAGE_QUOTA_EXCEEDED } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { JournalNoteForm } from './journal-note-form';

const session = vi.hoisted(() => ({ ending: new AbortController() }));
vi.mock('@/features/auth', () => ({ useSession: () => ({ sessionSignal: () => session.ending.signal }) }));

const FILES = '/worksites/w-1/files';
const ENTRIES = '/worksites/w-1/journal/2026-12-05/entries';
const ENTRY = {
  id: 'n-1',
  date: '2026-12-05',
  kind: JournalEntryKind.INCIDENT,
  text: 'Fuite',
  taskId: null,
  taskLabel: null,
  taskDropped: false,
  photos: [],
  correctsEntryId: null,
  authorId: 'u-1',
  authorLabel: 'Karim',
  notedAt: '2026-12-05T08:00:00.000Z',
  clockAdjusted: false,
  receivedAt: '2026-12-05T08:00:01.000Z',
  late: false,
  withdrawnAt: null,
  withdrawnByLabel: null,
  withdrawnReason: null,
};

let api: MockAdapter;
let keys = 0;
beforeEach(() => {
  session.ending = new AbortController();
  keys = 0;
  vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `00000000-0000-4000-8000-00000000000${(keys += 1)}` as `${string}-${string}-${string}-${string}-${string}`);
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  vi.restoreAllMocks();
  cleanup();
});

const posted = () => api.history.post.filter((request) => request.url === ENTRIES).map((request) => JSON.parse(request.data as string));
const uploads = () => api.history.post.filter((request) => request.url === FILES);
const photo = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

function fill(text = 'Fuite sur la conduite', photos: File[] = []) {
  fireEvent.change(screen.getByLabelText('Type de note'), { target: { value: JournalEntryKind.INCIDENT } });
  fireEvent.change(screen.getByLabelText('Texte'), { target: { value: text } });
  if (photos.length > 0) {
    fireEvent.change(screen.getByLabelText('Photos (6 au plus)'), { target: { files: photos } });
  }
}
const send = (name = 'Enregistrer la note') => fireEvent.click(screen.getByRole('button', { name }));

const FULL = { statusCode: 409, message: 'x', errors: [{ field: 'file', code: STORAGE_QUOTA_EXCEEDED, message: 'x' }] };

describe('taking a note', () => {
  it('sends each photo, then the note under its key with their files — and says it is taken', async () => {
    api.onPost(FILES).replyOnce(201, { id: 'f-1' }).onPost(FILES).replyOnce(201, { id: 'f-2' });
    api.onPost(ENTRIES).reply(201, ENTRY);
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed={false} />);
    fill('Fuite sur la conduite', [photo('a.jpg'), photo('b.jpg')]);
    send();

    expect(await screen.findByText('Note enregistrée.')).toBeTruthy();
    expect(uploads()).toHaveLength(2);
    expect(posted()[0]).toMatchObject({ clientId: '00000000-0000-4000-8000-000000000001', kind: 'incident', text: 'Fuite sur la conduite', photoFileIds: ['f-1', 'f-2'] });
  });

  it('after an answer lost: the same note, under the same key and time, its photos not sent again — nothing to change', async () => {
    api.onPost(FILES).replyOnce(201, { id: 'f-1' });
    api.onPost(ENTRIES).networkErrorOnce().onPost(ENTRIES).replyOnce(200, ENTRY);
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed={false} />);
    fill('Fuite sur la conduite', [photo('a.jpg')]);
    send();
    await screen.findByRole('button', { name: 'Renvoyer' });
    // Said by the buttons, under every field: the top of the form is off a phone's screen.
    expect(screen.getByLabelText(/^Photos/).compareDocumentPosition(screen.getByRole('alert')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    expect((screen.getByLabelText('Texte') as HTMLTextAreaElement).disabled).toBe(true);
    expect((screen.getByLabelText('Type de note') as HTMLSelectElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Recommencer avec une nouvelle saisie' })).toBeNull();

    send('Renvoyer');
    await screen.findByText('Note enregistrée.');
    expect(uploads()).toHaveLength(1);
    const [first, second] = posted();
    expect(second).toEqual(first);
  });

  it('sends its photos again, under the same key, when the API no longer has one', async () => {
    api.onPost(FILES).replyOnce(201, { id: 'f-1' }).onPost(FILES).replyOnce(201, { id: 'f-9' });
    api
      .onPost(ENTRIES)
      .replyOnce(400, { statusCode: 400, message: 'x', errors: [{ field: 'photoFileIds', code: JOURNAL_ERRORS.photoGone, message: 'x' }] })
      .onPost(ENTRIES)
      .replyOnce(201, ENTRY);
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed={false} />);
    fill('Fuite sur la conduite', [photo('a.jpg')]);
    send();
    expect(await screen.findByText(/Une photo n’a pas pu être jointe/)).toBeTruthy();

    send('Renvoyer');
    await screen.findByText('Note enregistrée.');
    expect(uploads()).toHaveLength(2);
    const [first, second] = posted();
    expect(second!.clientId).toBe(first!.clientId);
    expect(second!.photoFileIds).toEqual(['f-9']);
  });

  it('after a refusal that says nothing was taken, « start again » opens the note under a new key', async () => {
    api
      .onPost(ENTRIES)
      .replyOnce(409, { statusCode: 409, message: 'x', errors: [{ field: 'clientId', code: JOURNAL_ERRORS.clientIdTaken, message: 'x' }] })
      .onPost(ENTRIES)
      .replyOnce(201, ENTRY);
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed={false} />);
    fill();
    send();
    fireEvent.click(await screen.findByRole('button', { name: 'Recommencer avec une nouvelle saisie' }));
    expect((screen.getByLabelText('Texte') as HTMLTextAreaElement).disabled).toBe(false);
    send();

    await screen.findByText('Note enregistrée.');
    const [first, second] = posted();
    expect(second!.clientId).not.toBe(first!.clientId);
  });

  it('no room for a photo: said, the rest kept — sent again once there is room, under the same key', async () => {
    api.onPost(FILES).replyOnce(201, { id: 'f-1' }).onPost(FILES).replyOnce(409, FULL).onPost(FILES).replyOnce(201, { id: 'f-2' });
    api.onPost(ENTRIES).reply(201, ENTRY);
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed={false} />);
    fill('Fuite sur la conduite', [photo('a.jpg'), photo('b.jpg')]);
    send();
    expect(await screen.findByText(/l’espace de l’entreprise pour les fichiers est plein. La note n’est pas enregistrée/)).toBeTruthy();
    expect(posted()).toHaveLength(0);
    send('Renvoyer');
    await screen.findByText('Note enregistrée.');
    expect(uploads()).toHaveLength(3);
    expect(posted()[0]).toMatchObject({ clientId: '00000000-0000-4000-8000-000000000001', photoFileIds: ['f-1', 'f-2'] });
  });

  it('no room for a photo: sent with those already gone only — and still without it after an answer lost', async () => {
    api.onPost(FILES).replyOnce(201, { id: 'f-1' }).onPost(FILES).replyOnce(409, FULL);
    api.onPost(ENTRIES).networkErrorOnce().onPost(ENTRIES).replyOnce(200, ENTRY);
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed={false} />);
    fill('Fuite sur la conduite', [photo('a.jpg'), photo('b.jpg')]);
    send();
    const without = await screen.findByRole('button', { name: 'Envoyer avec la photo déjà partie' });
    expect(screen.getByText('Pas envoyée').closest('li')?.textContent).toContain('b.jpg');
    expect(posted()).toHaveLength(0);
    fireEvent.click(without);
    await screen.findByText(/Pas de réponse/);
    expect(screen.queryByText('b.jpg')).toBeNull();
    send('Renvoyer');
    await screen.findByText('Note enregistrée.');
    expect(uploads()).toHaveLength(2);
    const [first, second] = posted();
    expect(first!.photoFileIds).toEqual(['f-1']);
    expect(second).toEqual(first);
  });

  it('no room for the only photo: the note may go without one', async () => {
    api.onPost(FILES).reply(409, FULL);
    api.onPost(ENTRIES).reply(201, ENTRY);
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed={false} />);
    fill('Fuite sur la conduite', [photo('a.jpg')]);
    send();
    fireEvent.click(await screen.findByRole('button', { name: 'Envoyer sans photo' }));
    await screen.findByText('Note enregistrée.');
    expect(posted()[0]!.photoFileIds).toEqual([]);
  });

  it('says a note taken on a closed day is late', async () => {
    api.onPost(ENTRIES).reply(201, { ...ENTRY, late: true });
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed />);
    fill();
    send();
    expect(await screen.findByText('Note enregistrée comme tardive : la journée était close.')).toBeTruthy();
  });

  it('sends nothing that says nothing', async () => {
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed={false} />);
    fill(' … ');
    send();
    expect(await screen.findByText(/Écrivez la note/)).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
  });

  it('takes the note on the task chosen — on the day otherwise', async () => {
    api.onPost(ENTRIES).reply(201, ENTRY);
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed={false} tasks={[{ id: 't-2', label: 'Terrassement › Déblai' }]} />);
    fill();
    fireEvent.change(screen.getByLabelText('Tâche'), { target: { value: 't-2' } });
    send();
    fireEvent.click(await screen.findByRole('button', { name: 'Une autre note' }));
    fill();
    send();
    await screen.findByText('Note enregistrée.');
    expect(posted().map((body) => body.taskId)).toEqual(['t-2', null]);
  });

  it('adds photos to those chosen, shows them, lets one go — and keeps six at most', async () => {
    api.onPost(FILES).replyOnce(201, { id: 'f-1' }).onPost(FILES).replyOnce(201, { id: 'f-3' });
    api.onPost(ENTRIES).reply(201, ENTRY);
    renderWithProviders(<JournalNoteForm worksiteId="w-1" date="2026-12-05" closed={false} />);
    fill('Fuite sur la conduite', [photo('a.jpg'), photo('b.jpg')]);
    fireEvent.change(screen.getByLabelText('Photos (6 au plus)'), { target: { files: [photo('c.jpg')] } });
    expect(screen.getByText('c.jpg')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retirer la photo 2' }));
    expect(screen.queryByText('b.jpg')).toBeNull();

    fireEvent.change(screen.getByLabelText('Photos (6 au plus)'), { target: { files: [1, 2, 3, 4, 5].map((n) => photo(`x${n}.jpg`)) } });
    expect(screen.getByText('6 photos au plus par note.')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Retirer la photo/ })).toHaveLength(6);
    // The five added past the bound: one of them kept, the four others let go.
    for (let left = 4; left > 0; left -= 1) {
      fireEvent.click(screen.getByRole('button', { name: 'Retirer la photo 3' }));
    }
    send();
    await screen.findByText('Note enregistrée.');
    expect(uploads().map((request) => (request.data as FormData).get('file') as File).map((file) => file.name)).toEqual(['a.jpg', 'c.jpg']);
  });
});
