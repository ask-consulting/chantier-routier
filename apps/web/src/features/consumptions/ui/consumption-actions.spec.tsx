import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONSUMPTION_ERRORS, MaterialUnit, type IMaterialConsumption, type IWorksiteTask } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';

/** The rights held, on this worksite only: another one's open nothing here. */
const rights = vi.hoisted(() => ({ held: new Set<string>() }));
vi.mock('@/features/auth', () => ({
  usePermission: (permission: string, worksiteId?: string) => worksiteId === 'ws-1' && rights.held.has(permission),
}));
import { WorksiteConsumptions } from './worksite-consumptions';

const TASKS = [
  { id: 'p', label: 'Terrassement', children: [{ id: 't-1', label: 'Décapage', children: [] }, { id: 't-2', label: 'Remblai', children: [] }] },
] as unknown as IWorksiteTask[];

const line = (over: Partial<IMaterialConsumption> = {}): IMaterialConsumption => ({
  id: 'c-2', clientId: 'k-2', taskId: 't-1', materialId: 'm-sand', labels: { fr: 'Sable', ar: 'رمل' }, label: null,
  unit: MaterialUnit.CUBIC_METRE, quantity: 12.5, usedOn: '2026-12-07', recordedByLabel: 'Hedi J.', recordedAt: '2026-12-07T09:00:00Z',
  cancelledAt: null, cancelledByLabel: null, replacedById: null, ...over,
});
const refusal = (status: number, code: string) => [status, { statusCode: status, message: 'x', errors: [{ field: 'id', code, message: 'x' }] }] as const;

let api: MockAdapter;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 11:00 in Tunis on 7 December: seven days back is 30 November.
  vi.setSystemTime(new Date('2026-12-07T10:00:00Z'));
  rights.held = new Set();
  api = new MockAdapter(apiClient);
  // jsdom has no modal dialog: open it as a plain one, closed by `close()`.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  api.restore();
  cleanup();
  vi.useRealTimers();
});

const show = (lines: IMaterialConsumption[] = [line()]) => {
  api.onGet(/material-consumptions/).reply(200, lines);
  renderWithProviders(<WorksiteConsumptions worksiteId="ws-1" tasks={TASKS} />);
};
const posted = () => api.history.post.map((request) => ({ url: request.url, data: request.data === undefined ? undefined : JSON.parse(request.data as string) }));

describe('cancelling or correcting a consumption from the web (docs/25), under consumption:record', () => {
  it('without consumption:record: no column, no button — reading stays', async () => {
    rights.held = new Set(['worksite:read']);
    show();
    await screen.findByRole('table');
    expect(screen.queryByRole('columnheader', { name: 'Actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Corriger|Annuler/ })).toBeNull();
  });

  it('offered on a live line of the last 7 days only — never on a cancelled one, nor further back', async () => {
    rights.held = new Set(['consumption:record']);
    show([
      line(),
      line({ id: 'c-edge', usedOn: '2026-11-30' }),
      line({ id: 'c-old', usedOn: '2026-11-29' }),
      line({ id: 'c-1', usedOn: '2026-12-06', cancelledAt: '2026-12-07T09:00:00Z', cancelledByLabel: 'Hedi J.', replacedById: 'c-2' }),
    ]);
    const rows = within(await screen.findByRole('table')).getAllByRole('row').slice(1);
    expect(screen.getByRole('columnheader', { name: 'Actions' })).toBeTruthy();
    expect(within(rows[0]!).getByRole('button', { name: 'Corriger la ligne \u2068Sable\u2069' })).toBeTruthy();
    expect(within(rows[1]!).getByRole('button', { name: 'Annuler la ligne \u2068Sable\u2069' })).toBeTruthy();
    expect(within(rows[2]!).queryByRole('button')).toBeNull();
    expect(within(rows[3]!).queryByRole('button')).toBeNull();
  });

  it('cancels: no body, the list read again, the question closed', async () => {
    rights.held = new Set(['consumption:record']);
    api.onPost('/material-consumptions/c-2/cancel').reply(204);
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la ligne \u2068Sable\u2069' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la ligne' }));
    await waitFor(() => expect(posted()).toEqual([{ url: '/material-consumptions/c-2/cancel', data: undefined }]));
    await waitFor(() => expect(api.history.get.length).toBe(2));
    await waitFor(() => expect(screen.queryByText('Annuler cette ligne ?')).toBeNull());
  });

  it('cancelled already (409 alreadyCancelled): taken as done — closed, no error', async () => {
    rights.held = new Set(['consumption:record']);
    api.onPost('/material-consumptions/c-2/cancel').reply(...refusal(409, CONSUMPTION_ERRORS.alreadyCancelled));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la ligne \u2068Sable\u2069' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la ligne' }));
    await waitFor(() => expect(screen.queryByText('Annuler cette ligne ?')).toBeNull());
    expect(screen.queryByText(/déjà été annulée/)).toBeNull();
  });

  it('the API’s window has the last word: a 400 usedOnOutOfRange said, the question kept open', async () => {
    rights.held = new Set(['consumption:record']);
    api.onPost('/material-consumptions/c-2/cancel').reply(...refusal(400, CONSUMPTION_ERRORS.usedOnOutOfRange));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la ligne \u2068Sable\u2069' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler la ligne' }));
    expect(await screen.findByText(/se corrige ou s’annule dans les 7 jours/)).toBeTruthy();
    expect(screen.getByText('Annuler cette ligne ?')).toBeTruthy();
  });

  it('corrects: the same material, the task, quantity and day chosen — no other field, never a price', async () => {
    rights.held = new Set(['consumption:record']);
    api.onPost('/material-consumptions/c-2/replace').reply(201, line({ id: 'c-3', quantity: 10.25 }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Corriger la ligne \u2068Sable\u2069' }));
    fireEvent.change(await screen.findByLabelText('Quantité'), { target: { value: '10,25' } });
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('combobox', { name: 'Tâche' }), { target: { value: 't-2' } });
    fireEvent.change(within(dialog).getByLabelText('Date'), { target: { value: '2026-12-05' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Corriger' }));

    await waitFor(() => expect(posted()).toHaveLength(1));
    const [sent] = posted();
    expect(sent!.url).toBe('/material-consumptions/c-2/replace');
    expect(Object.keys(sent!.data).sort()).toEqual(['clientId', 'materialId', 'quantity', 'taskId', 'usedOn']);
    expect(sent!.data).toMatchObject({ taskId: 't-2', materialId: 'm-sand', quantity: 10.25, usedOn: '2026-12-05' });
    expect(sent!.data.clientId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent!.data.clientId).not.toBe('k-2');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('the quantity pre-filled as the list writes it — « 12,5 », never « 12.5 » — and sent back as the number', async () => {
    rights.held = new Set(['consumption:record']);
    api.onPost('/material-consumptions/c-2/replace').reply(201, line({ id: 'c-3' }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Corriger la ligne \u2068Sable\u2069' }));
    expect((await screen.findByLabelText('Quantité') as HTMLInputElement).value).toBe('12,5');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Corriger' }));
    await waitFor(() => expect(posted()).toHaveLength(1));
    expect(posted()[0]!.data.quantity).toBe(12.5);
  });

  it('a quantity the API would refuse is said before sending — nothing sent', async () => {
    rights.held = new Set(['consumption:record']);
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Corriger la ligne \u2068Sable\u2069' }));
    fireEvent.change(await screen.findByLabelText('Quantité'), { target: { value: '1,2345' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Corriger' }));
    expect(await screen.findByText('Trois décimales au plus.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Quantité'), { target: { value: '0' } });
    expect(screen.getByText('La quantité doit être un nombre plus grand que zéro.')).toBeTruthy();
    expect(api.history.post).toHaveLength(0);
  });

  it('after a cut, sent again under the same key: the API answers the same new line, never a second one', async () => {
    rights.held = new Set(['consumption:record']);
    api.onPost('/material-consumptions/c-2/replace').networkErrorOnce().onPost('/material-consumptions/c-2/replace').replyOnce(200, line({ id: 'c-3' }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Corriger la ligne \u2068Sable\u2069' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Corriger' }));
    expect(await screen.findByText('L’opération n’a pas abouti. Réessayez.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Quantité'), { target: { value: '11' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Corriger' }));
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]!.data.clientId).toBe(posted()[0]!.data.clientId);
  });

  it('a refusal (409 taskHasChildren) said under its own words; the next try under a new key', async () => {
    rights.held = new Set(['consumption:record']);
    api.onPost('/material-consumptions/c-2/replace').replyOnce(...refusal(409, CONSUMPTION_ERRORS.taskHasChildren)).onPost('/material-consumptions/c-2/replace').replyOnce(201, line({ id: 'c-3' }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Corriger la ligne \u2068Sable\u2069' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Corriger' }));
    expect(await screen.findByText('Cette tâche a maintenant des sous-tâches : choisissez-en une.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Corriger' }));
    await waitFor(() => expect(posted()).toHaveLength(2));
    expect(posted()[1]!.data.clientId).not.toBe(posted()[0]!.data.clientId);
  });
});
