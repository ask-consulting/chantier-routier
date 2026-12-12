import { Permission, PAYROLL_AMOUNT_MAX, PAYROLL_ERRORS, type IAccessGrant, type IWorker } from '@chantia/shared';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { WorkerDrawer } from './worker-drawer';

/** The pay read and managed by default: the rate is shown and set. */
const EVERYWHERE: IAccessGrant = {
  accesses: [{ permissions: [Permission.PAYROLL_READ, Permission.PAYROLL_MANAGE], allWorksites: true, worksiteIds: [] }],
};
let grant: IAccessGrant | null = EVERYWHERE;
vi.mock('@/features/auth', () => ({
  // As the grant says: the pay read reads the rates, and only that.
  usePermission: (permission: Permission) => grant?.accesses.some((access) => access.permissions.includes(permission)) ?? false,
  useAccessGrant: () => grant,
}));


/**
 * One drawer, two doors — create when `worker` is `null`, edit otherwise.
 *
 * Unlike an invitation, a worker produces nothing to hand back: success just
 * closes the drawer. That is the property worth pinning here — a form that
 * silently stays open after saving looks exactly like a form that failed.
 */

const existing: IWorker = {
  id: 'worker-1',
  organizationId: 'org-1',
  name: 'Karim Benali',
  qualification: 'Maçon',
  hourlyRate: 18500,
  active: true,
  updatedAt: '2026-12-05T10:00:00.000Z',
};

let mock: MockAdapter;

/** Handlers only ever add — the first one registered always wins — so a fresh reply means a fresh mock. */
function mockReply(status: number, body?: unknown): void {
  mock.reset();
  // The worker's rate comes from the pay, whatever else is answered.
  mock.onGet('/payroll/rates').reply(200, [{ workerId: 'worker-1', hourlyRate: 18500 }]);
  mock.onAny().reply(status, body);
}

function fillCreate(): void {
  fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Amina Cherif' } });
  fireEvent.change(screen.getByLabelText('Taux horaire'), { target: { value: '16' } });
}

beforeEach(() => {
  grant = EVERYWHERE;
  mock = new MockAdapter(apiClient);
  mockReply(200, { id: 'worker-9' });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});

afterEach(() => {
  mock.restore();
  cleanup();
});

describe('« Enregistrer » pressed again after a lost answer', () => {
  const amina = { ...existing, id: 'w-9', name: 'amina  Cherif', qualification: null };
  const lose = async (list: [number, unknown?], onOpen = vi.fn()) => {
    mock.reset();
    mock.onGet('/payroll/rates').reply(200, []);
    mock.onGet(/^\/workers\?/).reply(...list);
    mock.onPost('/workers').networkErrorOnce().onPost('/workers').reply(201, { id: 'worker-9' });
    const onClose = vi.fn();
    renderWithProviders(<WorkerDrawer open onClose={onClose} onOpen={onOpen} />);
    fillCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await screen.findByText(/c’est peut-être déjà enregistré/);
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    return { onClose, onOpen };
  };
  const sendIds = () => mock.history.post.map((call) => call.headers?.['x-send-id'] as string);
  const listOf = (...items: unknown[]): [number, unknown] => [200, { items, total: items.length, page: 1, limit: 100 }];

  it('in the list, whatever the case, the spaces and whether active: never added twice', async () => {
    const { onClose, onOpen } = await lose(listOf({ ...amina, active: false }));
    expect(await screen.findByText(/Un ouvrier porte ce nom : .*amina Cherif/)).toBeTruthy();
    // The advice on a name already taken would say the same thing twice.
    expect(screen.queryByText(/^Un ouvrier porte déjà ce nom/)).toBeNull();
    expect(mock.history.post).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir sa fiche' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'w-9' }));
  });

  it('said to be somebody else: added, under a new id, and the drawer closes', async () => {
    const { onClose } = await lose(listOf(amina));
    fireEvent.click(await screen.findByRole('button', { name: 'En ajouter un autre' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(new Set(sendIds()).size).toBe(2);
  });

  it('not in the list: sent again as it was, under the same id', async () => {
    const { onClose } = await lose(listOf({ ...amina, name: 'Amina Cherif Trabelsi' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(sendIds()).toHaveLength(2);
    expect(new Set(sendIds()).size).toBe(1);
  });

  it('the list not read: nothing is sent, and that is said', async () => {
    await lose([503]);
    expect(await screen.findByText(/rien de nouveau n’a été envoyé/)).toBeTruthy();
    expect(mock.history.post).toHaveLength(1);
  });
});

describe('a name another active worker already has (docs/21)', () => {
  const advice = /^Un ouvrier porte déjà ce nom/;
  const asked = () => mock.history.get.filter((request) => request.url?.startsWith('/workers?'));
  const listed = (...names: [string, string][]) => {
    mock.reset();
    mock.onGet('/payroll/rates').reply(200, [{ workerId: 'worker-1', hourlyRate: 18500 }]);
    mock.onGet(/^\/workers\?/).reply(200, { items: names.map(([id, name]) => ({ ...existing, id, name })), total: names.length, page: 1, limit: 100 });
    mock.onPost('/workers').reply(201, { id: 'worker-9' });
  };

  it('is said, once the typing stops, whatever the case and the spaces — and the worker is recorded all the same', async () => {
    listed(['w-7', 'amina  CHERIF']);
    const onClose = vi.fn();
    renderWithProviders(<WorkerDrawer open onClose={onClose} onOpen={() => {}} />);
    fillCreate();
    expect(screen.queryByText(advice)).toBeNull();
    expect((await screen.findByText(advice)).getAttribute('role')).toBe('status');
    expect(asked().map((request) => request.url)).toEqual(['/workers?limit=100&search=Amina+Cherif&active=true']);
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('is not looked for again once recorded: the list would hold the one just added', async () => {
    listed();
    const onClose = vi.fn();
    renderWithProviders(<WorkerDrawer open onClose={onClose} onOpen={() => {}} />);
    fillCreate();
    await waitFor(() => expect(asked()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(asked()).toHaveLength(1);
  });

  it('gives way to « it may be recorded already »: the name found may be this very worker’s', async () => {
    listed(['w-9', 'Amina Cherif']);
    mock.onPost('/workers').networkError();
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);
    fillCreate();
    await screen.findByText(advice);
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await screen.findByText(/c’est peut-être déjà enregistré/);
    expect(screen.queryByText(advice)).toBeNull();
    // Another field changed: still not known whether it was recorded.
    fireEvent.change(screen.getByLabelText('Qualification'), { target: { value: 'Grutière' } });
    expect(screen.getByText(/c’est peut-être déjà enregistré/)).toBeTruthy();
    expect(screen.queryByText(advice)).toBeNull();
  });

  it('goes as soon as the name changes, and says nothing of one that only contains it', async () => {
    listed(['w-7', 'Amina Cherif']);
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);
    fillCreate();
    await screen.findByText(advice);
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Amina' } });
    expect(screen.queryByText(advice)).toBeNull();
    await waitFor(() => expect(asked()).toHaveLength(2));
    await waitFor(() => expect(screen.queryByText(advice)).toBeNull());
  });

  it('says nothing of the worker being edited, nor when the list cannot be read', async () => {
    listed(['worker-1', existing.name]);
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    await waitFor(() => expect(asked()).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText(advice)).toBeNull();
    cleanup();

    mock.reset();
    mock.onGet(/^\/workers\?/).reply(403);
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);
    fillCreate();
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(screen.queryByText(advice)).toBeNull();
    expect((screen.getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('WorkerDrawer, creating', () => {
  it('cannot be saved while the name or the rate is empty', () => {
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);

    const save = screen.getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    fillCreate();
    expect(save.disabled).toBe(false);
  });

  it('refuses a rate of zero — nobody works for free', () => {
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);
    fillCreate();
    fireEvent.change(screen.getByLabelText('Taux horaire'), { target: { value: '0' } });

    expect((screen.getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('does not show the active toggle — a new worker has no state to ask about', () => {
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);

    expect(screen.queryByLabelText('Actif')).toBeNull();
  });

  it('creates through POST /workers, trimmed and parsed', async () => {
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);
    fillCreate();
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: '  Amina Cherif  ' } });
    fireEvent.change(screen.getByLabelText('Qualification'), {
      target: { value: '  Conductrice d’engin  ' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      const request = mock.history.post[0];
      expect(request?.url).toMatch(/\/workers$/);
      expect(JSON.parse(request?.data as string)).toEqual({
        name: 'Amina Cherif',
        qualification: 'Conductrice d’engin',
        hourlyRate: 16000,
        active: true,
      });
    });
  });

  it('keeps one space between the words of a name: the search finds it as it reads', async () => {
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);
    fillCreate();
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: ' Amina   Cherif ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    expect(JSON.parse(mock.history.post[0]?.data as string).name).toBe('Amina Cherif');
  });

  it('says under the rate a rate past the bound, with the bound — refused by the API on `hourlyRate` (#603)', async () => {
    mockReply(400, { message: 'x', errors: [{ field: 'hourlyRate', code: PAYROLL_ERRORS.rateInvalid, message: 'x', params: { max: PAYROLL_AMOUNT_MAX } }] });
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);
    fillCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    const said = await screen.findByText(/^Écrivez un montant en dinars, au-dessus de zéro, et .+ au plus\.$/);
    // The bound as the screen writes an amount: a million dinars, its millimes written after the comma.
    expect(said.textContent!).toMatch(/\u20661\u202f000\u202f000,000\u2069/);
  });

  it('sends null rather than an empty string for a blank qualification', async () => {
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);
    fillCreate();

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      const request = mock.history.post[0];
      expect(JSON.parse(request?.data as string).qualification).toBeNull();
    });
  });

  it('closes on success — there is nothing left to show', async () => {
    const onClose = vi.fn();
    renderWithProviders(<WorkerDrawer open onClose={onClose} onOpen={() => {}} />);
    fillCreate();

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('reports a refusal without pretending it was something else', async () => {
    mockReply(400, { message: 'invalid' });
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);
    fillCreate();

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText('Vérifiez les champs : l’un d’eux n’est pas accepté.')).toBeTruthy();
  });

  it('with no answer, says it may be recorded — not that it failed', async () => {
    mockReply(503);
    renderWithProviders(<WorkerDrawer open onClose={() => {}} onOpen={() => {}} />);
    fillCreate();
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    const said = await screen.findByText(/c’est peut-être déjà enregistré/);
    // Beside the button that was pressed, not above a form longer than the screen.
    expect(document.querySelector('form')!.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('stays open, filled in, when the save fails', async () => {
    mockReply(400, { message: 'invalid' });
    const onClose = vi.fn();
    renderWithProviders(<WorkerDrawer open onClose={onClose} onOpen={() => {}} />);
    fillCreate();

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await screen.findByText('Vérifiez les champs : l’un d’eux n’est pas accepté.');

    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Nom') as HTMLInputElement).value).toBe('Amina Cherif');
  });
});

describe('WorkerDrawer, a worker paid otherwise while the file does not say the way', () => {
  it('keeps the hourly box closed for a worker paid by the day — the API would refuse it', async () => {
    mock.reset();
    mock.onGet('/payroll/rates').reply(200, [{ workerId: 'worker-1', hourlyRate: null, payBasis: 'day', rate: 50_000 }]);
    mock.onAny().reply(200, { id: 'worker-1' });
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    const box = (await screen.findByLabelText('Taux horaire')) as HTMLInputElement;
    expect(box.disabled).toBe(true);
    expect(box.value).toBe('');
    expect(screen.getByText('Cet ouvrier n’est pas payé à l’heure : son taux ne se change pas encore ici.')).toBeTruthy();
    // The rest of the file still saves, with no rate.
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Karim B.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    expect(JSON.parse(mock.history.patch[0]!.data as string)).not.toHaveProperty('hourlyRate');
  });
});

describe('WorkerDrawer, editing', () => {
  it('prefills every field from the worker, active state included', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    // The current rate is read from the pay first: the form opens once it is there.
    await screen.findByLabelText('Nom');

    expect((screen.getByLabelText('Nom') as HTMLInputElement).value).toBe('Karim Benali');
    expect((screen.getByLabelText('Qualification') as HTMLInputElement).value).toBe('Maçon');
    expect((screen.getByLabelText('Taux horaire') as HTMLInputElement).value).toBe('18,5');
    expect((screen.getByLabelText('Actif') as HTMLInputElement).checked).toBe(true);
  });

  it('edits through PATCH on the worker’s own id', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    // The current rate is read from the pay first: the form opens once it is there.
    await screen.findByLabelText('Nom');

    fireEvent.change(screen.getByLabelText('Taux horaire'), { target: { value: '21.000' } });
    expect((screen.getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /21\sdinars/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      const request = mock.history.patch[0];
      expect(request?.url).toMatch(/\/workers\/worker-1$/);
      // Made on the copy as it was opened: refused if changed since.
      expect(JSON.parse(request?.data as string)).toMatchObject({
        hourlyRate: 21000,
        expectedUpdatedAt: '2026-12-05T10:00:00.000Z',
      });
    });
  });

  it('sends no rate when only the name changed — an old copy of it never comes back', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    await screen.findByLabelText('Nom');

    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Karim B.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    const sent = JSON.parse(mock.history.patch[0]?.data as string) as Record<string, unknown>;
    expect(sent.name).toBe('Karim B.');
    expect(sent).not.toHaveProperty('hourlyRate');
  });

  it('reads the rates again once a worker is saved, so a drawer reopened starts on the new one', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    await screen.findByLabelText('Nom');
    const ratesRead = () => mock.history.get.filter((request) => request.url === '/payroll/rates').length;
    expect(ratesRead()).toBe(1);

    fireEvent.change(screen.getByLabelText('Taux horaire'), { target: { value: '21' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => expect(ratesRead()).toBe(2));
  });

  it('says the worker was changed meanwhile, and stays open', async () => {
    mockReply(409, {
      message: 'This worker was changed meanwhile',
      errors: [{ field: 'expectedUpdatedAt', code: 'form.errors.stale', message: '…' }],
    });
    const onClose = vi.fn();
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={onClose} onOpen={() => {}} />);
    // The current rate is read from the pay first: the form opens once it is there.
    await screen.findByLabelText('Nom');

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    expect(await screen.findByText(/Cet ouvrier a été modifié entre-temps/)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('unchecking Actif sends active: false — the reversible, voluntary state', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    // The current rate is read from the pay first: the form opens once it is there.
    await screen.findByLabelText('Nom');

    fireEvent.click(screen.getByLabelText('Actif'));
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      const request = mock.history.patch[0];
      expect(JSON.parse(request?.data as string).active).toBe(false);
    });
  });

  it('titles itself for editing, not creating', async () => {
    renderWithProviders(<WorkerDrawer open worker={existing} onClose={() => {}} onOpen={() => {}} />);
    // The current rate is read from the pay first: the form opens once it is there.
    await screen.findByLabelText('Nom');

    expect(screen.getByText('Modifier l’ouvrier')).toBeTruthy();
    expect(screen.queryByText('Ajouter un ouvrier')).toBeNull();
  });

  it('keeps the rate from one who reads every budget but not the pay: neither read nor set, nothing sent', async () => {
    grant = { accesses: [{ permissions: [Permission.BUDGET_READ], allWorksites: true, worksiteIds: [] }] };
    const { hourlyRate: _hidden, ...withoutRate } = existing;
    renderWithProviders(<WorkerDrawer open worker={withoutRate} onClose={() => {}} onOpen={() => {}} />);
    // The current rate is read from the pay first: the form opens once it is there.
    await screen.findByLabelText('Nom');

    const field = screen.getByLabelText('Taux horaire') as HTMLInputElement;
    expect(field.value).toBe('');
    expect(field.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Karim B.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      const sent = JSON.parse(mock.history.patch[0]?.data as string) as Record<string, unknown>;
      expect(sent.name).toBe('Karim B.');
      expect(sent).not.toHaveProperty('hourlyRate');
    });
    expect(mock.history.get.some((request) => request.url === '/payroll/rates')).toBe(false);
  });

  it('adds a worker whose rate is still to be set, for whoever may not set it', async () => {
    grant = null;
    renderWithProviders(<WorkerDrawer open worker={null} onClose={() => {}} onOpen={() => {}} />);
    // The current rate is read from the pay first: the form opens once it is there.
    await screen.findByLabelText('Nom');

    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Amina Cherif' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));

    await waitFor(() => {
      const sent = JSON.parse(mock.history.post[0]?.data as string) as Record<string, unknown>;
      expect(sent.name).toBe('Amina Cherif');
      expect(sent).not.toHaveProperty('hourlyRate');
    });
  });
});
