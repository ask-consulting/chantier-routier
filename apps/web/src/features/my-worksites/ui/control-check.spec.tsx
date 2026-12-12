import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ControlResult, STORAGE_QUOTA_EXCEEDED, type IControlCheck } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { ControlCheckPanel } from './control-check';

vi.mock('@/features/auth', () => ({
  useSession: () => ({ user: { id: 'me' }, sessionSignal: () => new AbortController().signal }),
}));

const WS = '11111111-1111-4111-8111-111111111111';
const TASK = '22222222-2222-4222-8222-222222222222';
const FILE_1 = '33333333-3333-4333-8333-333333333333';
const FILE_2 = '44444444-4444-4444-8444-444444444444';
const CHECKS = `/worksite-tasks/${TASK}/control-checks`;
const FILES = `/worksites/${WS}/files`;

const check = (over: Partial<IControlCheck>): IControlCheck => ({
  id: 'c-1',
  taskId: TASK,
  result: ControlResult.ACCEPTED,
  comment: null,
  photos: [{ fileId: FILE_1, url: 'https://files.example/1?sig=a', expiresAt: '2026-12-10T10:00:00.000Z' }],
  checkedById: 'u-1',
  checkedByLabel: 'Sami T.',
  checkedAt: '2026-12-09T09:00:00.000Z',
  clockAdjusted: false,
  receivedAt: '2026-12-09T09:00:05.000Z',
  ...over,
});

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

const panel = (canRecord = true) => renderWithProviders(<ControlCheckPanel worksiteId={WS} taskId={TASK} label="Essai de densité" canRecord={canRecord} />);
const photo = (name: string) => new File(['x'], name, { type: 'image/jpeg' });
const choose = (...files: File[]) => fireEvent.change(screen.getByLabelText(/^Photos/), { target: { files } });
const posted = () => api.history.post.filter((call) => call.url === CHECKS).map((call) => JSON.parse(call.data as string) as Record<string, unknown>);
const uploads = () => api.history.post.filter((call) => call.url === FILES).length;

const FULL = { statusCode: 409, message: 'x', errors: [{ field: 'file', code: STORAGE_QUOTA_EXCEEDED, message: 'x' }] };

describe('a control line’s checks, on the web (docs/02 §3.6)', () => {
  it('records a check accepted with its photo — sent first, as a control photo — then shows the history', async () => {
    api.onPost(FILES).reply(201, { id: FILE_1 });
    api.onPost(CHECKS).reply(201, check({}));
    api.onGet(CHECKS).reply(200, [check({})]);
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer un contrôle de « Essai de densité »' }));
    fireEvent.click(screen.getByLabelText('Accepté'));
    choose(photo('densite.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le contrôle' }));

    expect(await screen.findByRole('list', { name: 'Historique des contrôles' })).toBeTruthy();
    const form = api.history.post.find((call) => call.url === FILES)!.data as FormData;
    expect(form.get('kind')).toBe('control_photo');
    const [body] = posted();
    expect(body).toMatchObject({ result: ControlResult.ACCEPTED, comment: null, photoFileIds: [FILE_1] });
    expect(typeof body!.clientId).toBe('string');
    expect(Number.isNaN(Date.parse(body!.checkedAt as string))).toBe(false);
  });

  it('says what is missing before sending anything — a result, a photo, the reason of a refusal', () => {
    panel();
    fireEvent.click(screen.getByRole('button', { name: /^Enregistrer un contrôle/ }));
    const submit = screen.getByRole('button', { name: 'Enregistrer le contrôle' });
    fireEvent.click(submit);
    expect(screen.getByText('Choisissez accepté ou refusé.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Refusé'));
    fireEvent.click(submit);
    expect(screen.getByText(/Ajoutez au moins une photo/)).toBeTruthy();
    choose(photo('a.jpg'));
    expect(screen.getByLabelText('Motif du refus')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Motif du refus'), { target: { value: '   ' } });
    fireEvent.click(submit);
    expect(screen.getByText('Un refus a besoin de son motif.')).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
  });

  it('keeps six photos at most, and says so', () => {
    panel();
    fireEvent.click(screen.getByRole('button', { name: /^Enregistrer un contrôle/ }));
    choose(...Array.from({ length: 7 }, (_, index) => photo(`p${index}.jpg`)));
    expect(screen.getAllByRole('button', { name: /^Retirer la photo/ })).toHaveLength(6);
    expect(screen.getByText('6 photos au plus.')).toBeTruthy();
    // Back under the bound: no longer said.
    fireEvent.click(screen.getByRole('button', { name: 'Retirer la photo 1' }));
    expect(screen.queryByText('6 photos au plus.')).toBeNull();
  });

  it.each([0, 503])('an answer lost (%d): said so, tried again under the same key, its photo not sent twice', async (status) => {
    api.onPost(FILES).reply(201, { id: FILE_1 });
    if (status) {
      api.onPost(CHECKS).replyOnce(status);
    } else {
      api.onPost(CHECKS).networkErrorOnce();
    }
    api.onPost(CHECKS).reply(200, check({ result: ControlResult.REFUSED, comment: 'Compacité insuffisante' }));
    api.onGet(CHECKS).reply(200, []);
    panel();
    fireEvent.click(screen.getByRole('button', { name: /^Enregistrer un contrôle/ }));
    fireEvent.click(screen.getByLabelText('Refusé'));
    fireEvent.change(screen.getByLabelText('Motif du refus'), { target: { value: 'Compacité insuffisante' } });
    choose(photo('a.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le contrôle' }));

    // It may be recorded: never « not sent ».
    const said = await screen.findByText('Pas de réponse. Réessayez : le contrôle ne sera enregistré qu’une fois.');
    expect(document.activeElement?.contains(said)).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
    await screen.findByText('Aucun contrôle pour l’instant.');
    const [first, second] = posted();
    expect(second!.clientId).toBe(first!.clientId);
    expect(second!.checkedAt).toBe(first!.checkedAt);
    expect(uploads()).toBe(1);
  });

  it('a photo gone: each sent again, under the same key', async () => {
    let id = 0;
    api.onPost(FILES).reply(() => [201, { id: [FILE_1, FILE_2][id++] }]);
    api.onPost(CHECKS).replyOnce(400, { message: 'x', errors: [{ field: 'photoFileIds', code: 'controls.errors.photoGone', message: 'x' }] });
    api.onPost(CHECKS).reply(201, check({}));
    api.onGet(CHECKS).reply(200, [check({})]);
    panel();
    fireEvent.click(screen.getByRole('button', { name: /^Enregistrer un contrôle/ }));
    fireEvent.click(screen.getByLabelText('Accepté'));
    choose(photo('a.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le contrôle' }));

    const said = await screen.findByText(/Une photo n’est plus disponible/);
    // By the buttons, under every field: the top of the form is off a phone's screen.
    expect(screen.getByLabelText(/^Photos/).compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    await screen.findByRole('list', { name: 'Historique des contrôles' });
    const [first, second] = posted();
    expect(second!.clientId).toBe(first!.clientId);
    expect(second!.photoFileIds).toEqual([FILE_2]);
  });

  it('no room for a photo: sent with those already gone, never with none — a check needs its proof', async () => {
    api.onPost(FILES).replyOnce(409, FULL).onPost(FILES).replyOnce(201, { id: FILE_1 }).onPost(FILES).replyOnce(409, FULL);
    api.onPost(CHECKS).networkErrorOnce();
    api.onPost(CHECKS).reply(201, check({}));
    api.onGet(CHECKS).reply(200, [check({})]);
    panel();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer un contrôle de « Essai de densité »' }));
    fireEvent.click(screen.getByLabelText('Accepté'));
    choose(photo('a.jpg'), photo('b.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le contrôle' }));
    expect(await screen.findByText(/l’espace de l’entreprise pour les fichiers est plein. Le contrôle n’est pas enregistré/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Envoyer/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
    const without = await screen.findByRole('button', { name: 'Envoyer avec la photo déjà partie' });
    // The second one is missing, said on it — and nothing recorded until the person says so.
    expect(screen.getByText('Pas envoyée').closest('li')?.querySelector('[aria-label]')?.getAttribute('aria-label')).toBe('Photo choisie 2');
    expect(posted()).toHaveLength(0);
    // Its answer lost: « Réessayer » sends the same, under the same key — the missing photo not tried again.
    fireEvent.click(without);
    await waitFor(() => expect(posted()).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Envoyer avec/ })).toBeNull());
    const before = uploads();
    fireEvent.click(await screen.findByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('list', { name: 'Historique des contrôles' })).toBeTruthy();
    expect(posted()).toHaveLength(2);
    expect(posted()[0]!.photoFileIds).toEqual([FILE_1]);
    expect(posted()[1]).toEqual(posted()[0]);
    expect(uploads()).toBe(before);
  });

  it('lines added under it meanwhile: says so, and offers neither « Réessayer » nor « Recommencer »', async () => {
    api.onPost(FILES).reply(201, { id: FILE_1 });
    api.onPost(CHECKS).reply(409, { message: 'x', errors: [{ field: 'taskId', code: 'form.errors.taskHasChildren', message: 'x' }] });
    panel();
    fireEvent.click(screen.getByRole('button', { name: /^Enregistrer un contrôle/ }));
    fireEvent.click(screen.getByLabelText('Accepté'));
    choose(photo('a.jpg'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le contrôle' }));

    expect(await screen.findByText(/Des lignes ont été ajoutées sous celle-ci/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Recommencer' })).toBeNull();
    expect(posted()).toHaveLength(1);
  });

  it('the key taken by another request: « Recommencer » sends the check under a new key, at a new time', async () => {
    api.onPost(FILES).reply(201, { id: FILE_1 });
    api.onPost(CHECKS).replyOnce(409, { message: 'x', errors: [{ field: 'clientId', code: 'controls.errors.clientIdTaken', message: 'x' }] });
    api.onPost(CHECKS).reply(201, check({}));
    api.onGet(CHECKS).reply(200, [check({})]);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-10T08:00:00.000Z'));
      panel();
      fireEvent.click(screen.getByRole('button', { name: /^Enregistrer un contrôle/ }));
      fireEvent.click(screen.getByLabelText('Accepté'));
      choose(photo('a.jpg'));
      fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le contrôle' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Recommencer' }));
      vi.setSystemTime(new Date('2026-12-10T08:05:00.000Z'));
      fireEvent.click(screen.getByRole('button', { name: 'Enregistrer le contrôle' }));
      await screen.findByRole('list', { name: 'Historique des contrôles' });
    } finally {
      vi.useRealTimers();
    }
    const [first, second] = posted();
    expect(second!.clientId).not.toBe(first!.clientId);
    expect(first!.checkedAt).toBe('2026-12-10T08:00:00.000Z');
    expect(second!.checkedAt).toBe('2026-12-10T08:05:00.000Z');
  });

  it('shows the history newest first — the latest marked, the reason, the photos — and reads it once more when a link expired', async () => {
    api.onGet(CHECKS).reply(200, [
      check({ id: 'c-2', result: ControlResult.REFUSED, comment: 'Compacité insuffisante', clockAdjusted: true, checkedAt: '2026-12-09T20:08:00.000Z' }),
      check({ id: 'c-1' }),
    ]);
    panel(false);
    expect(screen.queryByRole('button', { name: /^Enregistrer un contrôle/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Historique des contrôles/ }));

    const list = await screen.findByRole('list', { name: 'Historique des contrôles' });
    const [latest, older] = within(list).getAllByRole('listitem');
    expect(within(latest!).getByText('Refusé')).toBeTruthy();
    expect(within(latest!).getByText('le dernier, celui qui compte')).toBeTruthy();
    expect(within(latest!).getByText('Compacité insuffisante')).toBeTruthy();
    expect(within(latest!).getByText(/L’heure du téléphone était fausse/)).toBeTruthy();
    // On the site's clock, on 24 hours: 20:08 UTC is 21:08 in Tunis — never « 9:08 PM » — the date kept on one line.
    const when = within(latest!).getByText(/21:08$/);
    expect(when.className).toContain('whitespace-nowrap');
    expect(when.textContent).not.toMatch(/AM|PM/);
    expect(when.parentElement!.textContent).toMatch(/par Sami T\., le /);
    expect(within(older!).getByText(/10:00$/)).toBeTruthy();
    expect(within(older!).queryByText('le dernier, celui qui compte')).toBeNull();

    const images = within(list).getAllByRole('img', { name: 'Photo 1' });
    fireEvent.error(images[0]!);
    fireEvent.error(images[1]!);
    await waitFor(() => expect(api.history.get.filter((call) => call.url === CHECKS)).toHaveLength(2));
  });
});
