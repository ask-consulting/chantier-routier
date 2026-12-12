import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { createTranslator } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, PlanNodeLevel, PROGRESS_ERRORS, type IMyWorksite, type IWorksiteTask } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import ar from '../../../../messages/ar.json';
import { lineMode } from '../model/done';

const held = vi.hoisted(() => ({ permissions: new Set<string>() }));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string) => held.permissions.has(permission),
  useSession: () => ({ user: { id: 'me' } }),
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
// The box served: the screen as it will be once the routes are on dev.
vi.mock('../model/done', async (importOriginal) => ({ ...(await importOriginal<typeof import('../model/done')>()), DONE_READY: true }));
import { WorksiteHome } from './worksite-home';

const ID = '11111111-1111-4111-8111-111111111111';
const WORKSITE: IMyWorksite = {
  id: ID,
  code: 'RN1-01',
  name: 'Réfection de la RN1',
  client: null,
  plannedStartDate: '2026-01-01',
  plannedEndDate: '2026-01-31',
  health: 'late',
  progress: 40,
  plannedProgress: 40,
  delayDays: 0,
  phases: [{ label: 'Chaussée', plannedStart: '2026-01-01', plannedEnd: '2026-01-31', progress: 40 }],
  nextSteps: [],
  memberCount: 1,
};
const leaf = (id: string, label: string, more: Partial<IWorksiteTask> = {}): IWorksiteTask => ({
  id,
  level: PlanNodeLevel.SUBTASK,
  label,
  isControl: false,
  plannedStart: '2026-01-06',
  plannedEnd: '2026-01-10',
  progress: 0,
  children: [],
  ...more,
});
const INSTALL = leaf('s1', 'Installation', { progressBy: 'done', completionId: 'ev-1', doneAt: null, doneByLabel: null });
const lines = (install: IWorksiteTask = INSTALL) => [
  install,
  leaf('s2', 'Enrobés', { progress: 30, progressBy: 'quantities', measure: { planned: 100, done: 30, unit: 't' } }),
  leaf('s3', 'Signalisation', { progress: 40, progressBy: 'requalify', completionId: null, doneAt: null }),
];
const plan = (install?: IWorksiteTask) => ({
  tasks: [
    {
      ...leaf('p1', 'Chaussée', { level: PlanNodeLevel.PHASE }),
      children: [{ ...leaf('t1', 'Couche de base', { level: PlanNodeLevel.TASK }), children: lines(install) }],
    },
  ],
});
const DONE = (doneByLabel: string | null) => ({ ...INSTALL, progress: 100, completionId: 'ev-2', doneAt: '2026-01-07T10:00:00.000Z', doneByLabel });
const PLAN_URL = `/worksites/${ID}/plan`;
const isolated = (text: string) => `\u2068${text}\u2069`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const posted = (url: string) => (mock.history.post ?? []).filter((call) => call.url === url).map((call) => JSON.parse(call.data as string));

let mock: MockAdapter;
beforeEach(() => {
  held.permissions = new Set([Permission.PROGRESS_RECORD]);
  mock = new MockAdapter(apiClient);
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close() {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  mock.restore();
  cleanup();
});

async function open() {
  renderWithProviders(<WorksiteHome worksite={WORKSITE} />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Avancement' }));
  await screen.findByText('Installation');
}
const dialog = () => screen.getByRole('dialog');

describe('the box « faite » (docs/27)', () => {
  it('asks first in the PO’s words, then marks against the latest event read, and reads the plan again', async () => {
    mock.onGet(PLAN_URL).replyOnce(200, plan()).onGet(PLAN_URL).reply(200, plan(DONE('Amel B.')));
    mock.onPost('/worksite-tasks/s1/done').reply(201);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Marquer faite : Installation' }));
    expect(within(dialog()).getByText(`Confirmer que ${isolated('Installation')} est faite ? Pour revenir en arrière, il faudra demander à votre supérieur.`)).toBeTruthy();
    expect(posted('/worksite-tasks/s1/done')).toEqual([]);
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Confirmer' }));

    await waitFor(() => expect(posted('/worksite-tasks/s1/done')).toHaveLength(1));
    const [body] = posted('/worksite-tasks/s1/done');
    expect(body.basedOn).toBe('ev-1');
    expect(body.clientId).toMatch(UUID);
    expect(await screen.findByText(new RegExp(`^Faite le .* par ${isolated('Amel B.')}$`))).toBeTruthy();
    expect(screen.getByText(`${isolated('Installation')} est marquée faite.`)).toBeTruthy();
    // Done: nothing to mark again, and no reopening without the right.
    expect(screen.queryByRole('button', { name: 'Marquer faite : Installation' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Rouvrir/ })).toBeNull();
  });

  it('sends nothing when the person cancels', async () => {
    mock.onGet(PLAN_URL).reply(200, plan());
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Marquer faite : Installation' }));
    // The footer's, not the close button's.
    fireEvent.click(within(dialog()).getAllByRole('button', { name: 'Annuler' }).at(-1)!);
    expect(posted('/worksite-tasks/s1/done')).toEqual([]);
  });

  it('sends the same mark under the same key after a failure unanswered, a new key after a refusal', async () => {
    mock.onGet(PLAN_URL).reply(200, plan());
    mock
      .onPost('/worksite-tasks/s1/done')
      .replyOnce(503)
      .onPost('/worksite-tasks/s1/done')
      .replyOnce(409, { message: 'x', errors: [{ field: 'basedOn', code: PROGRESS_ERRORS.doneChanged, message: 'x', params: { byLabel: 'Karim T.', kind: 'reopened' } }] })
      .onPost('/worksite-tasks/s1/done')
      .reply(201);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Marquer faite : Installation' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(posted('/worksite-tasks/s1/done')).toHaveLength(1));
    // Unanswered: the question stays open, and the same key goes again.
    expect(await within(dialog()).findByText('L’enregistrement a échoué. Réessayez.')).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(posted('/worksite-tasks/s1/done')).toHaveLength(2));
    const [first, second] = posted('/worksite-tasks/s1/done');
    expect(second).toEqual(first);
    // Refused for a change meanwhile: said with who, in the reader's words; the question closes.
    expect(await screen.findByText(`${isolated('Karim T.')} l’a rouverte entre-temps : rien n’a été écrit. Voici son état actuel.`)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Marquer faite : Installation' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(posted('/worksite-tasks/s1/done')).toHaveLength(3));
    expect(posted('/worksite-tasks/s1/done')[2].clientId).not.toBe(first.clientId);
  });

  it('takes a new key when the plan read again names another event: never the same key with another body', async () => {
    mock.onGet(PLAN_URL).replyOnce(200, plan()).onGet(PLAN_URL).reply(200, plan({ ...INSTALL, completionId: 'ev-9' }));
    mock.onPost('/worksite-tasks/s1/done').replyOnce(503).onPost('/worksite-tasks/s1/done').reply(201);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Marquer faite : Installation' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(posted('/worksite-tasks/s1/done')).toHaveLength(1));
    // Read again after the failure: another event since.
    await waitFor(() => expect((mock.history.get ?? []).filter((call) => call.url === PLAN_URL).length).toBeGreaterThan(1));
    await within(dialog()).findByText('L’enregistrement a échoué. Réessayez.');
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Confirmer' }));
    await waitFor(() => expect(posted('/worksite-tasks/s1/done')).toHaveLength(2));
    const [first, second] = posted('/worksite-tasks/s1/done');
    expect(second.basedOn).toBe('ev-9');
    expect(second.clientId).not.toBe(first.clientId);
  });

  it('reopens with a reason for whoever holds progress:reopen — never a blank one', async () => {
    held.permissions.add(Permission.PROGRESS_REOPEN);
    mock.onGet(PLAN_URL).replyOnce(200, plan(DONE('Amel B.'))).onGet(PLAN_URL).reply(200, plan());
    mock.onPost('/worksite-tasks/s1/reopen').reply(201);
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Rouvrir : Installation' }));
    const reopen = within(dialog()).getByRole('button', { name: 'Rouvrir la tâche' });
    fireEvent.change(within(dialog()).getByLabelText('Motif'), { target: { value: '   ' } });
    expect((reopen as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog()).getByLabelText('Motif'), { target: { value: '  Clôture mal posée  ' } });
    fireEvent.click(reopen);
    await waitFor(() => expect(posted('/worksite-tasks/s1/reopen')).toEqual([{ reason: 'Clôture mal posée', basedOn: 'ev-2' }]));
    expect(await screen.findByRole('button', { name: 'Marquer faite : Installation' })).toBeTruthy();
  });

  it('says a mark taken over from before in the reader’s words, and the history with its reasons', async () => {
    mock.onGet(PLAN_URL).reply(200, plan(DONE(null)));
    mock.onGet('/worksite-tasks/s1/completions').reply(200, [
      { id: 'ev-3', kind: 'reopened', at: '2026-01-08T15:05:00.000Z', byLabel: 'Karim T.', reason: 'Clôture mal posée' },
      { id: 'ev-2', kind: 'done', at: '2026-01-07T10:00:00.000Z', byLabel: null, reason: null },
    ]);
    await open();
    expect(screen.getByText(new RegExp(`par ${isolated('Reprise')}$`))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Historique' }));
    // On 24 hours, the site's clock: fr-TN alone would say « 4:05 PM ».
    expect(await screen.findByText(new RegExp(`^Rouverte par ${isolated('Karim T.')}, le .* 16:05$`))).toBeTruthy();
    expect(screen.getByText(isolated('Clôture mal posée'))).toBeTruthy();
    expect(screen.getByText(new RegExp(`^Faite par ${isolated('Reprise')}, le`))).toBeTruthy();
  });

  it('says the day alone when no name is sent, without a word of one — in the state and in the history', async () => {
    const { doneByLabel: _name, ...unnamed } = DONE(null);
    mock.onGet(PLAN_URL).reply(200, plan(unnamed));
    mock.onGet('/worksite-tasks/s1/completions').reply(200, [
      { id: 'ev-3', kind: 'reopened', at: '2026-01-08T15:05:00.000Z' },
      { id: 'ev-2', kind: 'done', at: '2026-01-07T10:00:00.000Z' },
    ]);
    await open();
    expect(screen.getByText(/^Faite le [^:]*2026$/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Historique' }));
    expect(await screen.findByText(/^Rouverte le .* 16:05$/)).toBeTruthy();
    expect(screen.getByText(/^Faite le .* 11:00$/)).toBeTruthy();
    expect(screen.queryByText(/Reprise| par /)).toBeNull();
  });

  it.each([
    ['doneOnUnnamed', 'كمّلت نهار 7 جانفي'],
    ['eventDoneUnnamed', 'تعلّمت كمّلت، نهار 7 جانفي'],
    ['eventReopenedUnnamed', 'عاودت تحلّت، نهار 7 جانفي'],
  ] as const)('says the day alone in tounsi too: %s', (key, words) => {
    expect(createTranslator({ locale: 'ar', messages: ar, namespace: 'myWorksites.done' })(key, { date: '7 جانفي' })).toBe(words);
  });

  it('offers no percentage by hand any more: measured from its quantities, a requalified one read only, to be marked', async () => {
    mock.onGet(PLAN_URL).reply(200, plan());
    await open();
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.getByText('Réalisé \u206630 / 100 t\u2069')).toBeTruthy();
    expect(screen.getByText(/^À requalifier : 40 % saisi avant/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Marquer faite : Signalisation' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Enrobés/ })).toBeNull();
  });

  it('lets whoever cannot record progress only read it', async () => {
    held.permissions = new Set();
    mock.onGet(PLAN_URL).reply(200, plan());
    await open();
    expect(screen.getByText('À faire')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Marquer faite/ })).toBeNull();
  });
});

describe('how a lowest line is entered', () => {
  it('follows progressBy once the box is served — the percentage by hand as long as it is not', () => {
    expect(lineMode(INSTALL, true)).toBe('box');
    expect(lineMode(INSTALL, false)).toBe('slider');
    expect(lineMode(leaf('x', 'x', { progressBy: 'requalify' }), true)).toBe('requalify');
    expect(lineMode(leaf('x', 'x', { progressBy: 'quantities', measure: null }), true)).toBe('measured');
    expect(lineMode(leaf('x', 'x', { progressFromQuantities: true }), false)).toBe('measured');
    expect(lineMode(leaf('x', 'x', { isControl: true, progressBy: 'control' }), true)).toBe('control');
    // An API that does not say it yet: as before.
    expect(lineMode(leaf('x', 'x'), true)).toBe('slider');
  });
});
