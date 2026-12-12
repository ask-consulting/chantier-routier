import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { siteToday, type ISafetyTalk, type ISafetyTalkPage } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { talkDays, talkMembers, type TalkTeamMember } from '../model/talk-form';

/** The rights held, on this worksite only: another one's open nothing here. */
const rights = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string, worksiteId?: string) => worksiteId === 'ws-1' && rights.held.has(permission),
}));
import { SafetyTalks } from './safety-talks';

const URL = '/worksites/ws-1/safety-talks';
const FIRST = `${URL}?limit=50`;
const TODAY = siteToday(new Date());
const TEAM: TalkTeamMember[] = [
  { workerId: 'w-1', name: 'Karim Benali', present: true },
  { workerId: 'w-2', name: 'Sami Trabelsi', present: true },
  { workerId: 'w-3', name: 'Hedi Jaziri', present: false },
  { workerId: 'w-4', name: 'Amel Gharbi', present: null },
];

const talk = (over: Partial<ISafetyTalk> = {}): ISafetyTalk => ({
  id: 't-1',
  worksiteId: 'ws-1',
  date: '2026-12-10',
  topic: { code: 'heat' },
  participants: [
    { workerId: 'w-1', name: 'Karim Benali' },
    { workerId: 'w-2', name: 'سامي' },
  ],
  participantCount: 2,
  notes: null,
  ledByLabel: 'Hedi B.',
  createdAt: '2026-12-10T07:30:00.000Z',
  ...over,
});
const page = (items: ISafetyTalk[], nextCursor: string | null = null): ISafetyTalkPage => ({ items, nextCursor });

let api: MockAdapter;
beforeEach(() => {
  rights.held = new Set();
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  api.restore();
  cleanup();
});

/** The page holds the day; each day, its own roll call (`teams`), or `null`: unreadable. */
function Page({ teams }: { teams: Record<string, TalkTeamMember[] | null | undefined> }) {
  const [day, setDay] = useState(TODAY);
  return <SafetyTalks worksiteId="ws-1" day={day} onDay={setDay} team={day in teams ? teams[day]! : TEAM} />;
}
const show = (teams: Record<string, TalkTeamMember[] | null | undefined> = {}) => renderWithProviders(<Page teams={teams} />);
const posted = () => api.history.post.map((call) => JSON.parse(call.data as string) as Record<string, unknown>);
const hold = async () => fireEvent.click(await screen.findByRole('button', { name: 'Tenir une causerie' }));
const topic = (value: string) => fireEvent.change(screen.getByLabelText('Le sujet'), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Enregistrer la causerie' }));

describe('who sees the talks (docs/36 §5.7)', () => {
  it('shows nothing, and asks nothing, without hse:report nor hse:read', async () => {
    rights.held = new Set(['worksite:read', 'timesheet:read']);
    show();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText('Causeries sécurité')).toBeNull();
    expect(api.history.get).toEqual([]);
  });

  it('under hse:read: the list, the topic in words, the names isolated — no form without hse:report', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(FIRST).reply(200, page([talk()]));
    show();
    const row = (await screen.findByText(/Chaleur/)).closest('li')!;
    expect(within(row).getByText(/2 participants/).textContent).toContain('\u2068سامي\u2069');
    expect(within(row).getByText(/^Tenue par /).textContent).toContain('\u2068Hedi B.\u2069');
    expect(screen.queryByRole('button', { name: 'Tenir une causerie' })).toBeNull();
    expect(screen.queryByText('Vous voyez les causeries que vous avez tenues.')).toBeNull();
  });

  it('under hse:report alone: one’s own, said so; names withheld — the count only, nothing in their place', async () => {
    rights.held = new Set(['hse:report']);
    api.onGet(FIRST).reply(200, page([talk({ participants: null, participantCount: 3 })]));
    show();
    expect(await screen.findByText('3 participants')).toBeTruthy();
    expect(screen.getByText('Vous voyez les causeries que vous avez tenues.')).toBeTruthy();
    expect(screen.queryByText(/Karim/)).toBeNull();
  });

  it('hse:read taken back, hse:report kept: the names leave the screen and the memory at once', async () => {
    rights.held = new Set(['hse:read', 'hse:report']);
    api.onGet(FIRST).replyOnce(200, page([talk()]));
    const view = show();
    expect((await screen.findByText(/2 participants/)).textContent).toContain('Karim Benali');
    api.onGet(FIRST).reply(() => new Promise(() => undefined));
    rights.held = new Set(['hse:report']);
    view.rerender(<Page teams={{}} />);
    expect(document.body.textContent).not.toContain('Karim Benali');
    expect(JSON.stringify(view.queryClient.getQueryCache().getAll().map((query) => query.state.data ?? null))).not.toContain('Karim');
  });

  it('a code it does not know: the topic left out, never shown raw; a free one as typed; one anonymised, said so', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(FIRST).reply(
      200,
      page([
        talk({ id: 't-1', topic: { code: 'lightning' } as never }),
        talk({ id: 't-2', topic: { text: 'Vent fort' } }),
        talk({ id: 't-3', topic: null, ledByLabel: null }),
      ]),
    );
    show();
    expect(await screen.findByText(/Vent fort/)).toBeTruthy();
    expect(screen.queryByText(/lightning/)).toBeNull();
    expect(screen.getByText('Le détail a été retiré à la fin de sa conservation.')).toBeTruthy();
    expect(screen.getByText(/^Tenue le /)).toBeTruthy();
  });

  it('pages back by the API’s cursor, as given — never built here', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(FIRST).reply(200, page([talk({ id: 't-1' })], 'opaque=='));
    api.onGet(`${URL}?limit=50&cursor=opaque%3D%3D`).reply(200, page([talk({ id: 't-2', topic: { code: 'ppe' } })]));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Plus anciennes' }));
    expect(await screen.findByText(/Équipements de protection/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Plus anciennes' })).toBeNull();
  });

  it('a right taken back: said apart from a failure', async () => {
    rights.held = new Set(['hse:read']);
    api.onGet(FIRST).reply(403, { statusCode: 403, message: 'Forbidden' });
    show();
    expect(await screen.findByText('Vous n’avez plus accès aux causeries de ce chantier.')).toBeTruthy();
  });
});

describe('holding a talk (docs/36 §3)', () => {
  beforeEach(() => {
    rights.held = new Set(['hse:report', 'timesheet:read']);
    api.onGet(FIRST).reply(200, page([]));
  });

  it('two of the same name: the trade after it, the advice once one nothing tells apart is ticked', async () => {
    const entry = (workerId: string, workerName: string, qualification: string | null) => ({ workerId, workerName, qualification, present: false });
    show({ [TODAY]: talkMembers([entry('w-1', 'Ali', 'Maçon'), entry('w-2', 'ali', null), entry('w-3', 'Sami', 'Grutier')]) });
    fireEvent.click(await screen.findByRole('button', { name: 'Tenir une causerie' }));
    expect(screen.getByLabelText('Sami')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('\u2068Ali\u2069 · \u2068Maçon\u2069'));
    expect(screen.queryByText(/^Plusieurs ouvriers portent ce nom/)).toBeNull();
    fireEvent.click(screen.getByLabelText('ali'));
    expect(screen.getByText(/^Plusieurs ouvriers portent ce nom/)).toBeTruthy();
  });

  it('without timesheet:read: who was there cannot be read — said, nobody guessed, nothing sent', async () => {
    rights.held = new Set(['hse:report']);
    show();
    await hold();
    expect(screen.getByText(/vient du pointage du jour, que vous ne pouvez pas lire/)).toBeTruthy();
    // The page's team is not offered either, even handed over.
    expect(screen.queryByLabelText('Karim Benali')).toBeNull();
    topic('heat');
    save();
    expect(await screen.findByText('Cochez qui était là : de 1 à 200 personnes.')).toBeTruthy();
    expect(api.history.post).toEqual([]);
  });

  it('those present ticked, the others offered; one unticked, one added — the body as the contract says', async () => {
    api.onPost(URL).reply(201, { ...talk(), replayed: false });
    show();
    await hold();
    expect((screen.getByLabelText('Karim Benali') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Hedi Jaziri') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText('Amel Gharbi') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByLabelText('Sami Trabelsi'));
    fireEvent.click(screen.getByLabelText('Hedi Jaziri'));
    topic('heat');
    fireEvent.change(screen.getByLabelText('Remarques (facultatif)'), { target: { value: '  Eau au pied du talus  ' } });
    save();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      date: TODAY,
      topic: { code: 'heat' },
      participants: ['w-1', 'w-3'],
      notes: 'Eau au pied du talus',
    });
    expect(api.history.post[0]!.url).toBe(URL);
  });

  it('a topic of one’s own goes as its text, trimmed — never a code beside it', async () => {
    api.onPost(URL).reply(201, { ...talk(), replayed: false });
    show();
    await hold();
    topic('other');
    fireEvent.change(screen.getByLabelText('Le sujet, en quelques mots'), { target: { value: '  Vent fort  ' } });
    save();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]).toMatchObject({ topic: { text: 'Vent fort' }, notes: null });
  });

  it('no topic, nobody ticked: said, nothing sent', async () => {
    show();
    await hold();
    fireEvent.click(screen.getByLabelText('Karim Benali'));
    fireEvent.click(screen.getByLabelText('Sami Trabelsi'));
    save();
    expect(await screen.findByText('Choisissez un sujet, ou écrivez-le.')).toBeTruthy();
    expect(screen.getByText('Cochez qui était là : de 1 à 200 personnes.')).toBeTruthy();
    expect(api.history.post).toEqual([]);
  });

  it('the days offered: today and the seven before it, no more — shared’s range', async () => {
    show();
    await hold();
    const days = within(screen.getByLabelText('Le jour')).getAllByRole('option');
    expect(days).toHaveLength(8);
  });

  it('another day: its own roll call, the ticks started again from it', async () => {
    const yesterday = talkDays(new Date())[1]!;
    show({ [yesterday]: [{ workerId: 'w-9', name: 'Nizar Ayari', present: true }] });
    await hold();
    fireEvent.click(screen.getByLabelText('Karim Benali'));
    fireEvent.change(screen.getByLabelText('Le jour'), { target: { value: yesterday } });
    expect((screen.getByLabelText('Nizar Ayari') as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByLabelText('Karim Benali')).toBeNull();
    // Back to today: Karim ticked again from the roll call, the hand's untick gone.
    fireEvent.change(screen.getByLabelText('Le jour'), { target: { value: TODAY } });
    expect((screen.getByLabelText('Karim Benali') as HTMLInputElement).checked).toBe(true);
  });

  it('tells the page when its form opens and closes — the roll call is read only in between', async () => {
    const onHolding = vi.fn();
    renderWithProviders(<SafetyTalks worksiteId="ws-1" day={TODAY} onDay={() => undefined} team={TEAM} onHolding={onHolding} />);
    expect(onHolding).not.toHaveBeenCalled();
    await hold();
    expect(onHolding).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(onHolding).toHaveBeenLastCalledWith(false);
  });

  it('the roll call still being read: never said unreadable, nobody offered yet', async () => {
    show({ [TODAY]: undefined });
    await hold();
    expect(screen.queryByText(/n’a pas pu être lue/)).toBeNull();
    expect(screen.queryByLabelText('Karim Benali')).toBeNull();
  });

  it('the roll call unreadable: said, nothing sent', async () => {
    show({ [TODAY]: null });
    await hold();
    expect(screen.getByText('L’équipe de ce jour n’a pas pu être lue : la causerie ne peut pas être enregistrée.')).toBeTruthy();
    topic('heat');
    save();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.history.post).toEqual([]);
  });

  it('one talk however many sends: its key kept after a cut, even through a 400 that follows — then a new form, a new key', async () => {
    api
      .onPost(URL)
      .networkErrorOnce()
      .onPost(URL)
      .replyOnce(400, { statusCode: 400, message: 'x', errors: [{ field: 'participants', code: 'hse.errors.participantNotOnWorksite', message: 'x' }] })
      .onPost(URL)
      .replyOnce(201, { ...talk(), replayed: false });
    show();
    await hold();
    topic('heat');
    save();
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(await screen.findByText('La causerie n’a pas pu être enregistrée. Réessayez.')).toBeTruthy();
    save();
    expect(await screen.findByText('Un participant n’est plus dans l’équipe du chantier : vérifiez la liste.')).toBeTruthy();
    save();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Enregistrer la causerie' })).toBeNull());
    const keys = posted().map((body) => body.requestId);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
    api.onPost(URL).reply(201, { ...talk(), replayed: false });
    await hold();
    topic('heat');
    save();
    await waitFor(() => expect(posted()).toHaveLength(4));
    expect(posted()[3]!.requestId).not.toBe(keys[0]);
  });

  it('a refusal alone renews the key: nothing was saved', async () => {
    api
      .onPost(URL)
      .replyOnce(400, { statusCode: 400, message: 'x', errors: [{ field: 'date', code: 'hse.errors.talkDateOutOfRange', message: 'x' }] })
      .onPost(URL)
      .replyOnce(201, { ...talk(), replayed: false });
    show();
    await hold();
    topic('heat');
    save();
    expect(await screen.findByText('Une causerie se note sur les 7 derniers jours, jamais à l’avance.')).toBeTruthy();
    save();
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[0]!.requestId).not.toBe(posted()[1]!.requestId);
  });

  it('a resend the API already had: « already recorded », the form closed', async () => {
    api.onPost(URL).reply(200, { ...talk(), replayed: true });
    show();
    await hold();
    topic('heat');
    save();
    expect(await screen.findByText('Cette causerie était déjà enregistrée : la voici dans la liste.')).toBeTruthy();
    expect(screen.queryByLabelText('Le sujet')).toBeNull();
  });

  it('a right taken back while the form is open: said', async () => {
    api.onPost(URL).reply(403, { statusCode: 403, message: 'Forbidden' });
    show();
    await hold();
    topic('heat');
    save();
    expect(await screen.findByText('Vous ne pouvez plus enregistrer de causerie sur ce chantier.')).toBeTruthy();
  });
});
