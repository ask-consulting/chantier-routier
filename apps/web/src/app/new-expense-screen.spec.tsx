import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpenseType, Permission } from '@chantia/shared';
import { CurrentWorksiteProvider, useCurrentWorksite } from '@/features/my-worksites';
import { apiClient } from '@/shared/api/http-client';
import { setCurrency } from '@/shared/lib/currency';
import { renderWithProviders } from '@/test/render';
import { NewExpenseScreen } from './worksite-screens';

/**
 * The page with the real current worksite: the next one is *read* after the
 * switch. With it in memory already, the form never left the page, and what
 * was lost on the first switch did not show.
 */
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const TASK = '33333333-3333-4333-8333-333333333333';

const rights = vi.hoisted(() => ({ refused: [] as string[], user: 'me' }));
vi.mock('@/features/auth', async (actual) => ({
  ...(await actual<object>()),
  useSession: () => ({ user: { id: rights.user }, sessionSignal: () => new AbortController().signal }),
  usePermission: (_permission: Permission, worksiteId?: string) => !rights.refused.includes(worksiteId ?? ''),
  useAccessSettled: () => true,
  usePermissionEverywhere: () => false,
}));

const site = (id: string, name: string) => ({ id, code: name, name, client: null, plannedStartDate: null, plannedEndDate: null, health: 'ok', progress: 0, plannedProgress: 0, delayDays: 0, phases: [], nextSteps: [], memberCount: 1 });
const task = { id: TASK, parentId: null, order: 1, label: 'Terrassement', children: [] };

/** The switcher, reduced to what it does. */
function Switch() {
  const { id, select } = useCurrentWorksite();
  return (
    <>
      <output>{id}</output>
      <button type="button" onClick={() => select(A)}>
        vers A
      </button>
      <button type="button" onClick={() => select(B)}>
        vers B
      </button>
    </>
  );
}

let api: MockAdapter;
let answerB: (status: number) => void;
beforeEach(() => {
  rights.refused = [];
  rights.user = 'me';
  setCurrency('TND');
  api = new MockAdapter(apiClient);
  api.onGet('/my-worksites').reply(200, [site(A, 'RN7 nord'), site(B, 'RN8 sud')]);
  api.onGet(`/my-worksites/${A}`).reply(200, site(A, 'RN7 nord'));
  // Never read before, and slow: it answers when the test says.
  api.onGet(`/my-worksites/${B}`).reply(() => new Promise((resolve) => (answerB = (status) => resolve([status, status === 200 ? site(B, 'RN8 sud') : {}]))));
  api.onGet(`/worksites/${A}/plan`).reply(200, { tasks: [task] });
  api.onGet(`/worksites/${B}/plan`).reply(200, { tasks: [] });
});
afterEach(() => {
  api.restore();
  cleanup();
});

const posted = () => api.history.post.map((request) => ({ url: request.url, body: JSON.parse(request.data as string) as Record<string, unknown> }));
const amount = () => (screen.getByLabelText('Montant (DT)') as HTMLInputElement).value;
const submit = () => document.querySelector('form button[type=submit]') as HTMLButtonElement;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

const page = () => (
  <CurrentWorksiteProvider initialId={A}>
    <Switch />
    <NewExpenseScreen />
  </CurrentWorksiteProvider>
);
async function open() {
  const view = renderWithProviders(page());
  await screen.findByLabelText('Montant (DT)');
  const tasks = await screen.findByRole('option', { name: 'Terrassement' });
  fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.FUEL } });
  fireEvent.change(screen.getByLabelText('Montant (DT)'), { target: { value: '12,500' } });
  fireEvent.change(tasks.closest('select')!, { target: { value: TASK } });
  return view;
}
const toB = async () => {
  press('vers B');
  await waitFor(() => expect(api.history.get.some((request) => request.url === `/my-worksites/${B}`)).toBe(true));
};

describe('the current worksite changes for one never read yet, an expense being typed', () => {
  it('keeps the amount, empties the task, and lets nothing leave until the worksite shown is read', async () => {
    api.onPost(/\/expenses$/).reply(201, { id: 'e-1', type: ExpenseType.FUEL, amount: 12_500 });
    await open();
    await toB();
    expect(amount()).toBe('12,500');
    expect(screen.getByText(/chantier RN8 sud/)).toBeTruthy();
    expect(submit().disabled).toBe(true);
    fireEvent.submit(submit().closest('form')!);
    expect(posted()).toHaveLength(0);

    await act(async () => answerB(200));
    await waitFor(() => expect(submit().disabled).toBe(false));
    expect(amount()).toBe('12,500');
    fireEvent.click(submit());
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(await screen.findByText(/enregistrée sur RN8 sud/)).toBeTruthy();
    expect(posted()[0]).toMatchObject({ url: `/worksites/${B}/expenses`, body: { amount: 12_500, taskId: null } });
  });

  it.each([
    ['read', 200, []],
    ['gone', 404, []],
    ['unreadable', 500, []],
    ['without the right to record there', 200, [B]],
  ])('sent with no answer, then a worksite %s: the same key and content on the first one, its task by its name', async (_case, status, refused) => {
    rights.refused = [...refused];
    api.onPost(/\/expenses$/).networkError();
    await open();
    fireEvent.click(submit());
    expect(await screen.findByText(/Pas de réponse/)).toBeTruthy();

    await toB();
    // Nothing leaves for the first one while the switcher shows the next being read.
    if (refused.length === 0) {
      expect(submit().disabled).toBe(true);
      fireEvent.submit(submit().closest('form')!);
      expect(posted()).toHaveLength(1);
    }
    await act(async () => answerB(status));
    expect(await screen.findByText(/RN7 nord — gardé pour cette saisie/)).toBeTruthy();
    await waitFor(() => expect(submit().disabled).toBe(false));
    expect((screen.getByRole('option', { name: 'Terrassement' }) as HTMLOptionElement).selected).toBe(true);
    press('Renvoyer');
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]).toEqual(posted()[0]);
    expect(posted()[0]).toMatchObject({ url: `/worksites/${A}/expenses`, body: { amount: 12_500, taskId: TASK } });
  });

  it('no right to record on the next one: said, the form out of sight, nothing asked there — back, what was typed is still there', async () => {
    rights.refused = [B];
    await open();
    // An advance asks the worksite's team: not there either.
    fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.ADVANCE } });
    await toB();
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
    expect(submit().closest('[hidden]')).toBeTruthy();
    // Complete again: only the closed form holds it back.
    fireEvent.change(screen.getByLabelText('Nature'), { target: { value: ExpenseType.FUEL } });
    fireEvent.submit(submit().closest('form')!);
    await act(async () => answerB(200));
    expect(screen.getByText('Accès refusé')).toBeTruthy();
    expect(api.history.get.filter((request) => request.url?.startsWith(`/worksites/${B}/`))).toEqual([]);
    expect(posted()).toHaveLength(0);

    press('vers A');
    await waitFor(() => expect(submit().closest('[hidden]')).toBeNull());
    expect(amount()).toBe('12,500');
    expect(screen.queryByText('Accès refusé')).toBeNull();
  });

  it('keeps nothing typed under another account', async () => {
    const view = await open();
    rights.user = 'somebody-else';
    view.rerender(page());
    await waitFor(() => expect(amount()).toBe(''));
  });
});
