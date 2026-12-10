import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ExternalRole,
  MeasurementStatus,
  Permission,
  SignatureMode,
  UserKind,
  UserRole,
  type IMeasurementStatement,
} from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { MeasurementStatement } from './measurement-statement';
import { MeasurementStatements } from './measurement-statements';

/**
 * The statements' screens (4b).
 *
 *   1. **The company drafts**: it adjusts a line, with a note when it parts from the proposal, and submits.
 *   2. **The engineer signs or refuses** a submitted statement — never the company's staff, whatever their profile.
 *   3. **An administrator records a signature given on paper**, with the signer's name and why.
 *   4. **An outside party reads what the statement claims**: no proposal column when the API sends none.
 *   5. **The API's refusal is said in words**, and a statement out of reach says so.
 */

let granted = new Set<Permission>();
let user: { kind: UserKind; externalRole: ExternalRole | null; role: UserRole } | null = null;
const push = vi.fn();
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission) => granted.has(permission),
  useSession: () => ({ user }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

const staff = (role: UserRole) => ({ kind: UserKind.STAFF, externalRole: null, role });
const ENGINEER = { kind: UserKind.EXTERNAL, externalRole: ExternalRole.ENGINEER, role: UserRole.WORKER };
const MANAGE = [Permission.MEASUREMENT_READ, Permission.MEASUREMENT_MANAGE];
const SIGN = [Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN];

const base: IMeasurementStatement = {
  id: 'ms-1',
  worksiteId: 'ws-1',
  number: 2,
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  status: MeasurementStatus.DRAFT,
  version: 4,
  createdByLabel: 'Amel Ben Salah',
  submittedAt: null,
  signedAt: null,
  signatureMode: null,
  signerName: null,
  signatureReason: null,
  recordedByLabel: null,
  returnReason: null,
  returnedByLabel: null,
  returnedByEngineer: false,
  lines: [
    { contractItemId: 'ci-1', number: '3.1', label: 'Couche de base', unit: 'm3', proposedQuantity: 300, quantity: 300, note: null },
    { contractItemId: 'ci-2', number: '3.2', label: 'Couche de roulement', unit: 'm2', proposedQuantity: 120, quantity: 110, note: 'métré' },
  ],
};
const submitted = { ...base, status: MeasurementStatus.SUBMITTED, submittedAt: '2026-12-01T08:00:00.000Z' };
/** As the API sends it to an outside party: no proposals. */
const outside = { ...submitted, lines: submitted.lines!.map(({ proposedQuantity: _proposed, ...line }) => line) };

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  granted = new Set(MANAGE);
  user = staff(UserRole.SITE_MANAGER);
  push.mockClear();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  api.restore();
  cleanup();
});

const buttons = () => screen.queryAllByRole('button').map((button) => button.textContent);

describe('MeasurementStatements', () => {
  it('lists the statements, and draws the next one up to the day given', async () => {
    api.onGet('/worksites/ws-1/measurement-statements').reply(200, [{ ...submitted, lines: undefined }]);
    api.onPost('/worksites/ws-1/measurement-statements').reply(201, { ...base, id: 'ms-3', number: 3 });
    renderWithProviders(<MeasurementStatements worksiteId="ws-1" />);

    expect(await screen.findByText('Attachement n° 2')).toBeTruthy();
    expect(screen.getByText('Soumis')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Nouvel attachement' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Dernier jour couvert/), { target: { value: '2026-12-15' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Établir' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/measurements/ms-3'));
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ periodEnd: '2026-12-15' });
  });

  it('offers no new statement to whoever only reads them', async () => {
    granted = new Set(SIGN);
    user = ENGINEER;
    api.onGet('/worksites/ws-1/measurement-statements').reply(200, []);
    renderWithProviders(<MeasurementStatements worksiteId="ws-1" />);

    expect(await screen.findByText('Aucun attachement')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Nouvel attachement' })).toBeNull();
  });
});

describe('MeasurementStatement', () => {
  it('lets the company adjust a line — a note when it parts from the proposal — and submit the draft', async () => {
    api.onGet('/measurement-statements/ms-1').reply(200, base);
    api.onPut('/measurement-statements/ms-1/lines/ci-1').reply(200, { ...base, version: 5 });
    api.onPost('/measurement-statements/ms-1/submit').reply(200, { ...submitted, version: 6 });
    renderWithProviders(<MeasurementStatement id="ms-1" />);

    expect(await screen.findByText('Proposé')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ajuster l’article 3.1'.replace('’', "'") }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Quantité/), { target: { value: '280,5' } });
    const save = within(dialog).getByRole('button', { name: 'Enregistrer' }) as HTMLButtonElement;
    // Parting from the proposal: not without a note.
    expect(save.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Note \(obligatoire/), { target: { value: ' métré contradictoire ' } });
    fireEvent.click(save);
    await waitFor(() => expect(api.history.put).toHaveLength(1));
    expect(JSON.parse(api.history.put[0]!.data as string)).toEqual({ version: 4, quantity: 280.5, note: 'métré contradictoire' });

    fireEvent.click(await screen.findByRole('button', { name: 'Soumettre au maître d’œuvre'.replace('’', "'") }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Soumettre' }));
    await waitFor(() => expect(api.history.post).toHaveLength(1));
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ version: 5 });
  });

  it('lets the engineer sign or refuse a submitted statement — with a reason — and shows no proposal', async () => {
    granted = new Set(SIGN);
    user = ENGINEER;
    api.onGet('/measurement-statements/ms-1').reply(200, outside);
    api.onPost('/measurement-statements/ms-1/refusal').reply(200, {
      ...base,
      lines: outside.lines,
      returnReason: 'couche de base à remesurer',
      returnedByLabel: 'Nadia Gharbi',
      returnedByEngineer: true,
    });
    renderWithProviders(<MeasurementStatement id="ms-1" />);

    expect(await screen.findByText('Couche de base')).toBeTruthy();
    expect(screen.queryByText('Proposé')).toBeNull();
    expect(buttons()).toEqual(['Refuser', 'Viser']);

    fireEvent.click(screen.getByRole('button', { name: 'Refuser' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Motif'), { target: { value: 'couche de base à remesurer' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Refuser' }));

    expect(await screen.findByText('Refusé par Nadia Gharbi (maître d’œuvre)'.replace('’', "'"))).toBeTruthy();
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ version: 4, reason: 'couche de base à remesurer' });
    expect(buttons()).toEqual([]);
  });

  it('signs as the engineer, and shows the signature as theirs', async () => {
    granted = new Set(SIGN);
    user = ENGINEER;
    api.onGet('/measurement-statements/ms-1').reply(200, outside);
    api.onPost('/measurement-statements/ms-1/signature').reply(200, {
      ...outside,
      status: MeasurementStatus.SIGNED,
      signedAt: '2026-12-02T09:00:00.000Z',
      signatureMode: SignatureMode.EXTERNAL,
      signerName: 'Nadia Gharbi',
    });
    renderWithProviders(<MeasurementStatement id="ms-1" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Viser' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Viser' }));

    expect(await screen.findByText(/^Visé par Nadia Gharbi \(maître d.œuvre\)/)).toBeTruthy();
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ version: 4 });
  });

  it('never offers the signature to the company’s staff, even holding measurement:sign', async () => {
    granted = new Set([...MANAGE, Permission.MEASUREMENT_SIGN]);
    user = staff(UserRole.SITE_MANAGER);
    api.onGet('/measurement-statements/ms-1').reply(200, submitted);
    renderWithProviders(<MeasurementStatement id="ms-1" />);

    expect(await screen.findByText('Couche de base')).toBeTruthy();
    expect(buttons()).toEqual(['Reprendre en brouillon']);
  });

  it('lets an administrator record a signature given on paper, with the signer and why', async () => {
    user = staff(UserRole.ADMIN);
    api.onGet('/measurement-statements/ms-1').reply(200, submitted);
    api.onPost('/measurement-statements/ms-1/offline-signature').reply(200, {
      ...submitted,
      status: MeasurementStatus.SIGNED,
      signedAt: '2026-12-02T09:00:00.000Z',
      signatureMode: SignatureMode.OFFLINE,
      signerName: 'Sami Trabelsi',
      signatureReason: 'visé en réunion de chantier',
      recordedByLabel: 'Amel Ben Salah',
    });
    renderWithProviders(<MeasurementStatement id="ms-1" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Enregistrer un visa papier' }));
    const dialog = screen.getByRole('dialog');
    const record = within(dialog).getByRole('button', { name: 'Enregistrer le visa' }) as HTMLButtonElement;
    fireEvent.change(within(dialog).getByLabelText('Motif'), { target: { value: 'visé en réunion de chantier' } });
    expect(record.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Signataire/), { target: { value: 'Sami Trabelsi' } });
    fireEvent.click(record);

    expect(await screen.findByText(/^Visé sur papier par Sami Trabelsi/)).toBeTruthy();
    expect(screen.getByText('Enregistré dans Chantia par Amel Ben Salah')).toBeTruthy();
    expect(JSON.parse(api.history.post[0]!.data as string)).toEqual({ version: 4, reason: 'visé en réunion de chantier', signerName: 'Sami Trabelsi' });
  });

  it('shows the engineer a paper signature by its signer alone — who recorded it and why are not theirs to read', async () => {
    granted = new Set(SIGN);
    user = ENGINEER;
    api.onGet('/measurement-statements/ms-1').reply(200, {
      ...outside,
      status: MeasurementStatus.SIGNED,
      signedAt: '2026-12-02T09:00:00.000Z',
      signatureMode: SignatureMode.OFFLINE,
      signerName: 'Sami Trabelsi',
      signatureReason: null,
      recordedByLabel: null,
    });
    renderWithProviders(<MeasurementStatement id="ms-1" />);

    expect(await screen.findByText(/^Visé sur papier par Sami Trabelsi/)).toBeTruthy();
    expect(screen.queryByText(/Enregistré dans Chantia par/)).toBeNull();
  });

  it('says the API’s refusal in words, and a statement out of reach as such', async () => {
    api.onGet('/measurement-statements/ms-1').reply(200, base);
    api.onPost('/measurement-statements/ms-1/submit').reply(400, {
      message: 'note',
      errors: [{ field: 'note', code: 'form.errors.measurementNoteRequired', message: 'note' }],
    });
    const { unmount } = renderWithProviders(<MeasurementStatement id="ms-1" />);

    fireEvent.click(await screen.findByRole('button', { name: /Soumettre au maître/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Soumettre' }));
    expect(await screen.findByText(/sans note : ajoutez-en une/)).toBeTruthy();
    unmount();

    api.onGet('/measurement-statements/ms-9').reply(404, { message: 'measurementStatement with id ms-9 not found' });
    renderWithProviders(<MeasurementStatement id="ms-9" />);
    expect(await screen.findByText('Attachement introuvable')).toBeTruthy();
  });
});
