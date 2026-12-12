import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientType, Permission, type IClient } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { manyOf, replyByPage } from '@/test/pages';
import { renderWithProviders } from '@/test/render';
import { ClientListPage } from './client-list-page';
import { ClientSelect } from './client-select';
import { ClientList } from './client-table';

/**
 * The clients screen, and the picker other screens borrow.
 *
 *   1. **The primary contact is on the row, with a number to dial.**
 *   2. **A foreman reads, but has no actions.**
 *   3. **A refused delete says what to do** — a client with worksites is the
 *      expected refusal, not an error to show raw.
 */

let granted = new Set<Permission>(Object.values(Permission));
vi.mock('@/features/auth', () => ({
  Can: ({ permission, children }: { permission: Permission; children: React.ReactNode }) =>
    granted.has(permission) ? children : null,
  usePermission: (permission: Permission) => granted.has(permission),
}));

const sousse: IClient = {
  id: 'client-1',
  organizationId: 'org-1',
  type: ClientType.LEGAL_ENTITY,
  firstName: null,
  lastName: null,
  legalName: 'Municipalité de Sousse',
  displayName: 'Municipalité de Sousse',
  billingAddress: { line1: null, line2: null, postalCode: null, city: 'Sousse', country: 'TN' },
  contacts: [
    {
      id: 'contact-1',
      firstName: 'Sami',
      lastName: 'Trabelsi',
      position: null,
      mobilePhone: '+216 98 123 456',
      landlinePhone: null,
      email: null,
      isPrimary: true,
    },
  ],
};

const benali: IClient = {
  ...sousse,
  id: 'client-2',
  type: ClientType.INDIVIDUAL,
  firstName: 'Karim',
  lastName: 'Benali',
  legalName: null,
  displayName: 'Benali Karim',
  billingAddress: { ...sousse.billingAddress, city: null },
  contacts: [],
};

let mock: MockAdapter;

function listBody(items: IClient[]) {
  return { items, total: items.length, page: 1, limit: 20 };
}

function mockReply(status: number, body?: unknown): void {
  mock.reset();
  mock.onAny().reply(status, body);
}

beforeEach(() => {
  granted = new Set(Object.values(Permission));
  mock = new MockAdapter(apiClient);
  mockReply(200, listBody([sousse, benali]));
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

describe('ClientList', () => {
  it('shows the primary contact with a number to dial', () => {
    renderWithProviders(<ClientList clients={[sousse]} onEdit={() => {}} />);

    expect(screen.getAllByText('Sami Trabelsi').length).toBeGreaterThan(0);
    const [dial] = screen.getAllByRole('link', { name: /98 123 456/ });
    expect(dial.getAttribute('href')).toBe('tel:+21698123456');
  });

  it('names the type, and says when the city is missing', () => {
    renderWithProviders(<ClientList clients={[benali]} onEdit={() => {}} />);

    expect(screen.getAllByText('Particulier').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Ville non renseignée').length).toBeGreaterThan(0);
  });

  it('gives a foreman no actions', () => {
    granted = new Set([Permission.CLIENT_READ]);
    renderWithProviders(<ClientList clients={[sousse]} onEdit={() => {}} />);

    expect(screen.queryByRole('button', { name: /Modifier/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Supprimer/ })).toBeNull();
  });

  it('calls onEdit with the row clicked', () => {
    const onEdit = vi.fn();
    renderWithProviders(<ClientList clients={[sousse, benali]} onEdit={onEdit} />);

    fireEvent.click(screen.getAllByRole('button', { name: /Modifier Benali Karim/ })[0]);

    expect(onEdit).toHaveBeenCalledWith(benali);
  });

  it('deletes once confirmed', async () => {
    renderWithProviders(<ClientList clients={[sousse]} onEdit={() => {}} />);
    mockReply(204);

    fireEvent.click(screen.getAllByRole('button', { name: /Supprimer Municipalité de Sousse/ })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Supprimer le client' })[0]);

    await waitFor(() => {
      expect(mock.history.delete[0]?.url).toMatch(/\/clients\/client-1$/);
    });
  });

  it('explains a refusal because of worksites, instead of the raw message', async () => {
    renderWithProviders(<ClientList clients={[sousse]} onEdit={() => {}} />);
    mockReply(409, { message: 'This client still has 2 worksite(s)' });

    fireEvent.click(screen.getAllByRole('button', { name: /Supprimer Municipalité de Sousse/ })[0]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Supprimer le client' })[0]);

    expect(
      (await screen.findAllByText(/Des chantiers sont encore rattachés à ce client/)).length,
    ).toBeGreaterThan(0);
  });
});

describe('ClientListPage', () => {
  it('lists what the API returns, with the count', async () => {
    renderWithProviders(<ClientListPage />);

    expect(await screen.findAllByText('Municipalité de Sousse')).not.toHaveLength(0);
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('sends the type filter to the server', async () => {
    renderWithProviders(<ClientListPage />);
    await screen.findAllByText('Municipalité de Sousse');

    const filter = screen
      .getAllByLabelText('Type')
      .find((element) => element.closest('dialog') === null) as HTMLElement;
    fireEvent.change(filter, { target: { value: ClientType.INDIVIDUAL } });

    await waitFor(() => {
      const asked = mock.history.get.map((request) => String(request.url));
      expect(asked.some((path) => path.includes('type=individual'))).toBe(true);
    });
  });

  it('says "aucun client" when there is none, and "no result" under a search', async () => {
    mockReply(200, listBody([]));
    renderWithProviders(<ClientListPage />);

    expect(await screen.findByText('Aucun client')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Rechercher'), { target: { value: 'tunis' } });
    expect(await screen.findByText('Aucun client ne correspond')).toBeTruthy();
  });

  it('reports a failed load', async () => {
    mockReply(500, { message: 'Base injoignable' });
    renderWithProviders(<ClientListPage />);

    expect(await screen.findByText(/Base injoignable/)).toBeTruthy();
  });

  it('opens the create drawer', async () => {
    renderWithProviders(<ClientListPage />);
    await screen.findAllByText('Municipalité de Sousse');

    fireEvent.click(screen.getByRole('button', { name: 'Nouveau client' }));

    expect(await screen.findByText('Créer une fiche client')).toBeTruthy();
  });
});

describe('ClientSelect', () => {
  it('tells two clients of one name apart by a phone, or the town', async () => {
    const twin = (id: string, displayName: string, phone: string | null, city: string | null) => ({ id, displayName, contacts: phone ? [{ mobilePhone: null, landlinePhone: phone }] : [], billingAddress: { city } });
    mock.reset();
    mock.onGet(/\/clients/).reply(200, { items: [twin('c1', 'Commune', '73 000 000', 'Sousse'), twin('c2', 'Commune', null, 'Sfax'), twin('c3', 'Ministère', '71 000 000', 'Tunis')], total: 3, page: 1, limit: 0 });
    renderWithProviders(<ClientSelect label="Client" value="" onChange={vi.fn()} />);
    await screen.findByRole('option', { name: 'Commune · 73 000 000' });
    expect(screen.getAllByRole('option').slice(1).map((option) => option.textContent)).toEqual(['Commune · 73 000 000', 'Commune · Sfax', 'Ministère']);
  });

  it('creates a client by its name without leaving the form, and picks it at once', async () => {
    const onChange = vi.fn();
    mock.reset();
    mock.onGet(/\/clients/).reply(200, listBody([sousse]));
    mock.onPost('/clients').reply(201, { ...sousse, id: 'client-new', legalName: 'Commune de Nabeul', displayName: 'Commune de Nabeul' });
    renderWithProviders(
      <form>
        <ClientSelect label="Client" value="" onChange={onChange} />
      </form>,
    );
    fireEvent.click(await screen.findByRole('button', { name: '+ Nouveau client' }));
    const box = screen.getByLabelText('Raison sociale');
    fireEvent.change(box, { target: { value: ' Commune de Nabeul ' } });
    // Enter creates the client — its default (sending the form it sits in) is stopped.
    // jsdom sends no form on Enter, so the event itself is what is checked.
    expect(fireEvent.keyDown(box, { key: 'Enter' })).toBe(false);

    await waitFor(() => expect(onChange).toHaveBeenCalledWith('client-new'));
    expect(JSON.parse(mock.history.post[0]!.data as string)).toEqual({
      type: ClientType.LEGAL_ENTITY,
      legalName: 'Commune de Nabeul',
      firstName: null,
      lastName: null,
    });
    expect(screen.queryByLabelText('Raison sociale')).toBeNull();
  });

  it('a person goes with both names, as the API asks', async () => {
    renderWithProviders(<ClientSelect label="Client" value="" onChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Nouveau client' }));
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: ClientType.INDIVIDUAL } });
    const button = screen.getByRole('button', { name: 'Créer et choisir' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText('Nom'), { target: { value: 'Trabelsi' } });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Prénom'), { target: { value: 'Sami' } });
    expect(button.disabled).toBe(false);
  });

  describe('created, its answer lost', () => {
    const create = async (items: unknown[], reply: [number, unknown?]) => {
      const onChange = vi.fn();
      mock.reset();
      mock.onGet(/\/clients/).replyOnce(200, listBody([sousse])).onGet(/\/clients/).reply(200, { ...listBody([sousse]), items });
      mock.onPost('/clients').reply(...reply);
      renderWithProviders(<ClientSelect label="Client" value="" onChange={onChange} />);
      fireEvent.click(await screen.findByRole('button', { name: '+ Nouveau client' }));
      fireEvent.change(screen.getByLabelText('Raison sociale'), { target: { value: 'Commune de Nabeul' } });
      fireEvent.click(screen.getByRole('button', { name: 'Créer et choisir' }));
      return onChange;
    };
    const nabeul = { ...sousse, id: 'client-new', displayName: 'Commune de Nabeul' };
    const recorded: [number, unknown] = [409, { message: 'x', errors: [{ field: 'request', code: 'request.errors.alreadyRecorded', message: 'x' }] }];

    it('is picked by its name, read again', async () => {
      const onChange = await create([sousse, nabeul], recorded);
      await waitFor(() => expect(onChange).toHaveBeenCalledWith('client-new'));
      expect(screen.queryByText(/choisissez-le dans la liste/)).toBeNull();
    });

    it('two of that name: never picked for the person, who is told to', async () => {
      const onChange = await create([sousse, nabeul, { ...nabeul, id: 'another' }], recorded);
      expect(await screen.findByText('Le client est créé : choisissez-le dans la liste.')).toBeTruthy();
      expect(screen.queryByLabelText('Raison sociale')).toBeNull();
      expect(onChange).not.toHaveBeenCalled();
      fireEvent.change(await screen.findByLabelText('Client'), { target: { value: sousse.id } });
      expect(screen.queryByText(/choisissez-le dans la liste/)).toBeNull();
    });

    it('the list not read again: created all the same, the person picks it', async () => {
      const onChange = vi.fn();
      mock.reset();
      mock.onGet(/\/clients/).replyOnce(200, listBody([sousse])).onGet(/\/clients/).reply(503);
      mock.onPost('/clients').reply(...recorded);
      renderWithProviders(<ClientSelect label="Client" value="" onChange={onChange} />);
      fireEvent.click(await screen.findByRole('button', { name: '+ Nouveau client' }));
      fireEvent.change(screen.getByLabelText('Raison sociale'), { target: { value: 'Commune de Nabeul' } });
      fireEvent.click(screen.getByRole('button', { name: 'Créer et choisir' }));

      expect(await screen.findByText('Le client est créé : choisissez-le dans la liste.')).toBeTruthy();
      expect(screen.queryByText(/n’a pas pu être créé|peut-être déjà enregistré/)).toBeNull();
      expect(onChange).not.toHaveBeenCalled();
    });

    it('not known to be there: said, the name kept', async () => {
      await create([sousse], [503]);
      expect(await screen.findByText(/c’est peut-être déjà enregistré/)).toBeTruthy();
      expect((screen.getByLabelText('Raison sociale') as HTMLInputElement).value).toBe('Commune de Nabeul');
    });

    it('pressed again with it in the list: not created twice, picked from there', async () => {
      const onChange = await create([sousse, nabeul], [503]);
      await screen.findByText(/c’est peut-être déjà enregistré/);
      // The name typed over: what was sent is still what is looked for.
      fireEvent.change(screen.getByLabelText('Raison sociale'), { target: { value: 'Commune de Nabeul-Ville' } });
      fireEvent.click(screen.getByRole('button', { name: 'Créer et choisir' }));
      expect(await screen.findByText(/Un client porte ce nom : .*Commune de Nabeul/)).toBeTruthy();
      expect(mock.history.post).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: 'Choisir ce client' }));
      expect(onChange).toHaveBeenCalledWith('client-new');
      expect(screen.queryByLabelText('Raison sociale')).toBeNull();
    });

    it('said to be another client: created', async () => {
      await create([sousse, nabeul], [503]);
      await screen.findByText(/c’est peut-être déjà enregistré/);
      fireEvent.click(screen.getByRole('button', { name: 'Créer et choisir' }));
      fireEvent.click(await screen.findByRole('button', { name: 'En ajouter un autre' }));
      await waitFor(() => expect(mock.history.post).toHaveLength(2));
    });
  });

  it('never stops the worksite’s form for a client left empty, and forgets a refusal once the name is typed again', async () => {
    mock.reset();
    mock.onGet(/\/clients/).reply(200, listBody([sousse]));
    mock.onPost('/clients').reply(400);
    renderWithProviders(
      <form>
        <ClientSelect label="Client" value="" onChange={() => {}} />
      </form>,
    );
    fireEvent.click(await screen.findByRole('button', { name: '+ Nouveau client' }));
    const box = screen.getByLabelText('Raison sociale') as HTMLInputElement;
    expect(box.required).toBe(false);
    expect(box.closest('form')!.checkValidity()).toBe(true);
    fireEvent.change(box, { target: { value: 'Commune' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer et choisir' }));
    expect(await screen.findByText(/n’a pas pu être créé/)).toBeTruthy();
    fireEvent.change(box, { target: { value: 'Commune de Nabeul' } });
    await waitFor(() => expect(screen.queryByText(/n’a pas pu être créé/)).toBeNull());
  });

  it('offers no creation without client:manage', async () => {
    granted = new Set([Permission.CLIENT_READ]);
    renderWithProviders(<ClientSelect label="Client" value="" onChange={() => {}} />);
    await screen.findByRole('option', { name: 'Benali Karim' });
    expect(screen.queryByRole('button', { name: '+ Nouveau client' })).toBeNull();
  });

  it('asks for every client at once, and lists them after "no client"', async () => {
    renderWithProviders(<ClientSelect label="Client" value="" onChange={() => {}} />);

    await screen.findByRole('option', { name: 'Municipalité de Sousse' });
    const options = screen.getAllByRole('option').map((option) => option.textContent);
    expect(options).toEqual(['Aucun client', 'Municipalité de Sousse', 'Benali Karim']);
    expect(String(mock.history.get[0]?.url)).toContain('paginated=false');
  });

  it('keeps showing a current client that is not in the list', async () => {
    mockReply(200, listBody([]));
    renderWithProviders(
      <ClientSelect
        label="Client"
        value="client-9"
        onChange={() => {}}
        current={{ id: 'client-9', displayName: 'Ancien client' }}
      />,
    );

    expect((screen.getByLabelText('Client') as HTMLSelectElement).value).toBe('client-9');
    expect(await screen.findByRole('option', { name: 'Ancien client' })).toBeTruthy();
  });

  it('hands the chosen id back', async () => {
    const onChange = vi.fn();
    renderWithProviders(<ClientSelect label="Client" value="" onChange={onChange} />);
    await screen.findByRole('option', { name: 'Benali Karim' });

    fireEvent.change(screen.getByLabelText('Client'), { target: { value: 'client-2' } });

    expect(onChange).toHaveBeenCalledWith('client-2');
  });
});

describe('past the first twenty', () => {
  it('shows the twenty-first, with the search kept', async () => {
    const rows = manyOf(21, (n) => ({ ...sousse, id: `c-${n}`, displayName: `Client ${n}` }));
    mock.reset();
    replyByPage(mock, '/clients', () => rows);
    renderWithProviders(<ClientListPage />);

    expect(await screen.findByText('20 sur 21')).toBeTruthy();
    expect(screen.queryAllByText('Client 21')).toHaveLength(0);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a' } });
    await waitFor(() => expect(mock.history.get.at(-1)?.url).toBe('/clients?search=a'));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Voir plus' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Voir plus' }));

    expect((await screen.findAllByText('Client 21')).length).toBeGreaterThan(0);
    expect(mock.history.get.filter((request) => request.url?.startsWith('/clients?')).at(-1)?.url).toContain('search=a');
    expect(mock.history.get.filter((request) => request.url?.includes('page=2'))).toHaveLength(1);
    expect(screen.getByText('21 sur 21')).toBeTruthy();
  });
});
