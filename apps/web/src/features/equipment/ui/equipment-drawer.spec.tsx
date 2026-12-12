import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AcquisitionMethod,
  EquipmentStatus,
  type IEquipment,
} from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { CATALOG } from '@/test/equipment-catalog';
import { renderWithProviders } from '@/test/render';
import { EquipmentDrawer } from './equipment-drawer';

/** budget:manage on every worksite: the money of a machine is set with it. */
let setsMoney = true;
vi.mock('@/features/auth', () => ({ usePermissionEverywhere: () => setsMoney }));

/**
 * The fleet drawer.
 *
 *   1. **The money section follows the acquisition method** — and only that
 *      method's fields travel.
 *   2. **The lifetime follows the type until it is typed in.**
 *   3. **What the machine will cost per day is previewed**, with the shared
 *      computation.
 */

const grader: IEquipment = {
  id: 'eq-1',
  organizationId: 'org-1',
  typeId: 'motor_grader',
  designation: 'Niveleuse 140K',
  fleetNumber: 'NV-01',
  brand: 'Caterpillar',
  model: '140K',
  serialNumber: null,
  registrationNumber: null,
  manufactureYear: 2021,
  status: EquipmentStatus.IN_SERVICE,
  acquisitionMethod: AcquisitionMethod.CASH_PURCHASE,
  acquisitionDate: '2025-03-01',
  supplier: null,
  contractEndDate: null,
  disposalDate: null,
  notes: null,
  purchasePrice: 420000000,
  residualValue: null,
  usefulLifeMonths: 72,
  monthlyPayment: null,
  buyoutValue: null,
  dailyRate: null,
  updatedAt: '2026-12-05T10:00:00.000Z',
};

let mock: MockAdapter;

/** The catalog always answers; everything else answers `status` and `body`. */
function mockReply(status: number, body?: unknown): void {
  mock.reset();
  mock.onGet('/equipment-catalog').reply(200, CATALOG);
  mock.onAny().reply(status, body);
}

function save(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement;
}

function change(label: string, value: string): void {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** The form mounts once the catalog has arrived. */
async function ready(): Promise<void> {
  await screen.findByLabelText('Catégorie');
}

function pickRoller(): void {
  change('Catégorie', 'compaction');
  change('Type', 'tandem_roller');
  change('Désignation', 'Compacteur tandem HAMM');
}

beforeEach(() => {
  setsMoney = true;
  mock = new MockAdapter(apiClient);
  mockReply(200, grader);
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

describe('EquipmentDrawer, the type', () => {
  it('fills the lifetime from the type, until it is typed in', async () => {
    renderWithProviders(<EquipmentDrawer open onClose={() => {}} onOpen={() => {}} />);
    await ready();

    pickRoller();
    expect((screen.getByLabelText('Durée d’amortissement (mois)') as HTMLInputElement).value).toBe('60');

    change('Durée d’amortissement (mois)', '48');
    change('Catégorie', 'site_equipment');
    change('Type', 'site_hut');
    expect((screen.getByLabelText('Durée d’amortissement (mois)') as HTMLInputElement).value).toBe('48');
  });

  it('only offers the types of the chosen category, and clears one from another', async () => {
    renderWithProviders(<EquipmentDrawer open onClose={() => {}} onOpen={() => {}} />);
    await ready();
    pickRoller();

    change('Catégorie', 'surveying');

    expect((screen.getByLabelText('Type') as HTMLSelectElement).value).toBe('');
    expect(screen.getByRole('option', { name: 'Station totale' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Compacteur tandem' })).toBeNull();
  });
});

describe('EquipmentDrawer, « Enregistrer » pressed again after a lost answer', () => {
  const roller = { ...grader, id: 'eq-9', designation: 'Compacteur tandem HAMM', fleetNumber: 'CP-02' };
  const lose = async (fleetNumber: string) => {
    mock.reset();
    mock.onGet('/equipment-catalog').reply(200, CATALOG);
    mock.onGet(/^\/equipment\?/).reply(200, { items: [roller], total: 1, page: 1, limit: 100 });
    mock.onPost('/equipment').networkErrorOnce().onPost('/equipment').reply(201, roller);
    const onOpen = vi.fn();
    renderWithProviders(<EquipmentDrawer open onClose={() => {}} onOpen={onOpen} />);
    await ready();
    pickRoller();
    change('N° de parc', fleetNumber);
    change('Date d’achat', '2026-01-01');
    change('Prix d’achat HT', '219000');
    fireEvent.click(save());
    await screen.findByText(/c’est peut-être déjà enregistré/);
    fireEvent.click(save());
    return onOpen;
  };

  it('in the list: not added twice, its page a press away', async () => {
    const onOpen = await lose('cp-02');
    expect(await screen.findByText(/Un engin porte ce nom : .*Compacteur tandem HAMM · CP-02/)).toBeTruthy();
    expect(mock.history.post).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Ouvrir sa fiche' }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'eq-9' }));
  });

  it('the same designation with another fleet number is another machine: sent', async () => {
    await lose('CP-03');
    await waitFor(() => expect(mock.history.post).toHaveLength(2));
  });
});

describe('EquipmentDrawer, the money', () => {
  it('asks a purchase for a price, previews the cost, and sends only purchase fields', async () => {
    renderWithProviders(<EquipmentDrawer open onClose={() => {}} onOpen={() => {}} />);
    await ready();
    pickRoller();
    change('Date d’achat', '2026-01-01');
    expect(save().disabled).toBe(true);

    // Read two ways, then not at all: asked, then said — never « required », there is something in the box.
    change('Prix d’achat HT', '219.000');
    expect(save().disabled).toBe(true);
    expect(screen.getByText('Quel montant voulez-vous dire ?')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    change('Prix d’achat HT', '219 00');
    expect(screen.getByText(/Montant non compris/)).toBeTruthy();
    change('Prix d’achat HT', '219 000');

    expect(save().disabled).toBe(false);
    expect(screen.getByText(/Amorti le/)).toBeTruthy();
    fireEvent.click(save());

    await waitFor(() => {
      expect(JSON.parse(mock.history.post[0]?.data as string)).toMatchObject({
        typeId: 'tandem_roller',
        acquisitionMethod: AcquisitionMethod.CASH_PURCHASE,
        acquisitionDate: '2026-01-01',
        purchasePrice: 219000000,
        usefulLifeMonths: 60,
        monthlyPayment: null,
        dailyRate: null,
        contractEndDate: null,
      });
    });
  });

  it('records a machine without its money for whoever does not set budgets everywhere', async () => {
    setsMoney = false;
    renderWithProviders(<EquipmentDrawer open onClose={() => {}} onOpen={() => {}} />);
    await ready();
    pickRoller();
    change('Date d’achat', '2026-01-01');

    expect(screen.queryByLabelText('Mode d’acquisition')).toBeNull();
    expect(screen.queryByLabelText(/Prix d’achat/)).toBeNull();
    expect(screen.getByText(/prix à saisir/)).toBeTruthy();
    fireEvent.click(save());

    await waitFor(() => expect(mock.history.post).toHaveLength(1));
    const sent = JSON.parse(mock.history.post[0]?.data as string) as Record<string, unknown>;
    expect(sent).toMatchObject({ typeId: 'tandem_roller', acquisitionDate: '2026-01-01' });
    for (const money of ['acquisitionMethod', 'purchasePrice', 'residualValue', 'usefulLifeMonths', 'dailyRate']) {
      expect(sent).not.toHaveProperty(money);
    }
  });

  it('changes a machine without touching its money', async () => {
    setsMoney = false;
    renderWithProviders(<EquipmentDrawer open equipment={grader} onClose={() => {}} onOpen={() => {}} />);
    await ready();
    // The date its cost is counted from moves with the money.
    expect(screen.queryByLabelText(/Date d’achat/)).toBeNull();
    change('Désignation', 'Niveleuse 140K bis');
    fireEvent.click(save());

    await waitFor(() => expect(mock.history.patch).toHaveLength(1));
    const sent = JSON.parse(mock.history.patch[0]?.data as string) as Record<string, unknown>;
    expect(sent).toMatchObject({ designation: 'Niveleuse 140K bis' });
    expect(sent).not.toHaveProperty('purchasePrice');
    expect(sent).not.toHaveProperty('acquisitionMethod');
    expect(sent).not.toHaveProperty('acquisitionDate');
    expect(sent).not.toHaveProperty('contractEndDate');
    // Made on the copy as it was opened: the API refuses it if changed since.
    expect(sent.expectedUpdatedAt).toBe('2026-12-05T10:00:00.000Z');
  });

  it('asks a lease for a payment and an end, and a buyout value', async () => {
    renderWithProviders(<EquipmentDrawer open onClose={() => {}} onOpen={() => {}} />);
    await ready();
    pickRoller();
    change('Mode d’acquisition', AcquisitionMethod.LEASING);

    expect(screen.queryByLabelText('Prix d’achat HT')).toBeNull();
    change('Mensualité HT', '3650');
    expect(save().disabled).toBe(true);
    change('Fin du contrat', '2029-12-31');
    change('Valeur de rachat', '15000');
    fireEvent.click(save());

    await waitFor(() => {
      expect(JSON.parse(mock.history.post[0]?.data as string)).toMatchObject({
        acquisitionMethod: AcquisitionMethod.LEASING,
        monthlyPayment: 3650000,
        buyoutValue: 15000000,
        purchasePrice: null,
        usefulLifeMonths: null,
      });
    });
  });

  it('asks a hire for a daily rate only, the end being optional', async () => {
    renderWithProviders(<EquipmentDrawer open onClose={() => {}} onOpen={() => {}} />);
    await ready();
    pickRoller();
    change('Mode d’acquisition', AcquisitionMethod.SHORT_TERM_RENTAL);
    change('Tarif journalier HT', '450.5');

    // A regex: the currency format separates with a narrow no-break space.
    expect(screen.getByText(/Coût aujourd’hui : \W*450,50.*par jour/)).toBeTruthy();
    fireEvent.click(save());

    await waitFor(() => {
      expect(JSON.parse(mock.history.post[0]?.data as string)).toMatchObject({
        dailyRate: 450500,
        contractEndDate: null,
      });
    });
  });

  it('marks a residual value above the price', async () => {
    renderWithProviders(<EquipmentDrawer open onClose={() => {}} onOpen={() => {}} />);
    await ready();
    pickRoller();
    change('Prix d’achat HT', '1000');
    change('Valeur résiduelle', '2000');

    expect(save().disabled).toBe(true);
    expect(screen.getByText('La valeur résiduelle dépasse le prix d’achat')).toBeTruthy();
  });
});

describe('EquipmentDrawer, editing and state', () => {
  it('warns, on a leased machine’s rate, that a new one reaches only the next assignments', async () => {
    renderWithProviders(
      <EquipmentDrawer
        open
        equipment={{
          ...grader,
          acquisitionMethod: AcquisitionMethod.SHORT_TERM_RENTAL,
          purchasePrice: null,
          usefulLifeMonths: null,
          dailyRate: 450000,
        }}
        onClose={() => {}}
      onOpen={() => {}} />,
    );
    await ready();

    expect(screen.getByText(/s’applique aux prochaines affectations/)).toBeTruthy();
  });

  it('prefills the machine, category included, and keeps its own lifetime', async () => {
    renderWithProviders(<EquipmentDrawer open equipment={grader} onClose={() => {}} onOpen={() => {}} />);
    await ready();

    expect((screen.getByLabelText('Catégorie') as HTMLSelectElement).value).toBe(
      'earthmoving',
    );
    expect((screen.getByLabelText('Type') as HTMLSelectElement).value).toBe('motor_grader');
    expect((screen.getByLabelText('Durée d’amortissement (mois)') as HTMLInputElement).value).toBe('72');
    expect(screen.getByText('Modifier le matériel')).toBeTruthy();
  });

  it('asks for a disposal date once retired', async () => {
    renderWithProviders(<EquipmentDrawer open equipment={grader} onClose={() => {}} onOpen={() => {}} />);
    await ready();

    change('Statut', EquipmentStatus.RETIRED);
    expect(save().disabled).toBe(true);
    change('Date de cession', '2026-09-01');
    fireEvent.click(save());

    await waitFor(() => {
      const sent = JSON.parse(mock.history.patch[0]?.data as string);
      expect(mock.history.patch[0]?.url).toMatch(/\/equipment\/eq-1$/);
      expect(sent).toMatchObject({ status: EquipmentStatus.RETIRED, disposalDate: '2026-09-01' });
    });
  });

  it('puts a taken fleet number under its field, and stays open', async () => {
    mockReply(409, {
      message: 'Fleet number NV-01 is already used',
      errors: [{ field: 'fleetNumber', code: 'form.errors.fleetNumberTaken', message: '…' }],
    });
    const onClose = vi.fn();
    renderWithProviders(<EquipmentDrawer open equipment={grader} onClose={onClose} onOpen={() => {}} />);
    await ready();

    fireEvent.click(save());

    expect(await screen.findByText('Ce numéro de parc est déjà utilisé')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says the machine was changed meanwhile, and stays open — nothing pinned to a field', async () => {
    mockReply(409, {
      message: 'This machine was changed meanwhile',
      errors: [{ field: 'expectedUpdatedAt', code: 'form.errors.stale', message: '…' }],
    });
    const onClose = vi.fn();
    renderWithProviders(<EquipmentDrawer open equipment={grader} onClose={onClose} onOpen={() => {}} />);
    await ready();

    fireEvent.click(save());

    expect(await screen.findByText(/modifié entre-temps par quelqu’un d’autre/)).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('falls back to a general alert, and closes on success', async () => {
    mockReply(500, { message: 'boom' });
    const onClose = vi.fn();
    renderWithProviders(<EquipmentDrawer open equipment={grader} onClose={onClose} onOpen={() => {}} />);
    await ready();

    fireEvent.click(save());
    expect(await screen.findByText('Le matériel n’a pas pu être enregistré.')).toBeTruthy();

    mockReply(200, grader);
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

it('a new machine with no answer: says it may be recorded', async () => {
  setsMoney = false;
  mockReply(503);
  renderWithProviders(<EquipmentDrawer open onClose={() => {}} onOpen={() => {}} />);
  await ready();
  pickRoller();
  fireEvent.click(save());
  const said = await screen.findByText(/c’est peut-être déjà enregistré/);
  // Beside the button that was pressed, not above a form longer than the screen.
  expect(document.querySelector('form')!.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
