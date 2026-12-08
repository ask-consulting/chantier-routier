import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Permission, type IWorksiteContract } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';
import { contractKeys } from '../api/contract.api';
import { factsOf, formOf } from '../model/market-sheet';

const held = vi.hoisted(() => ({ granted: new Set<string>() }));
vi.mock('@/features/auth', () => ({ usePermission: (permission: string) => held.granted.has(permission) }));
import { MarketSheet } from './market-sheet';

const URL = '/worksites/ws-1/contract';
const HOSTILE = '<img src=x onerror=alert(1)>';
const SHEET: IWorksiteContract = {
  worksiteId: 'ws-1',
  label: 'Aménagement des voiries communales',
  tenderNumber: 'AO 03/2027',
  lot: 'Lot 2',
  durationDays: 120,
  orderToStartDate: null,
  contractualEndDate: null,
  vatPermille: 190,
  retentionPermille: 25,
  performanceBondPermille: 30,
  penaltyPerDayDivisor: 2000,
  penaltyCapPermille: 50,
  warrantyMonths: 12,
  priceRevision: false,
  sources: {},
  updatedAt: '2026-12-08T10:00:00.000Z',
};
const sent = () => (mock.history.put ?? []).filter((call) => call.url === URL).map((call) => JSON.parse(call.data as string));
const dialog = () => screen.getByRole('dialog');
const type = (label: string, value: string) => fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(within(dialog()).getByRole('button', { name: 'Enregistrer' }));

let mock: MockAdapter;
beforeEach(() => {
  held.granted = new Set([Permission.CONTRACT_READ, Permission.CONTRACT_MANAGE]);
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

describe('the market sheet’s form, as typed', () => {
  it('keeps rates in thousandths from percent, one decimal, and clears an emptied fact', () => {
    const form = { ...formOf(SHEET), vatPercent: '19', retentionPercent: '2,5', lot: '  ', tenderNumber: ' AO 1 ' };
    expect(factsOf(form)).toEqual({ facts: expect.objectContaining({ vatPermille: 190, retentionPermille: 25, lot: null, tenderNumber: 'AO 1', priceRevision: false }) });
    // Read back the way it was written.
    expect(formOf(SHEET).retentionPercent).toBe('2.5');
  });

  it('names the fields typed wrong by the API’s own names, the label required', () => {
    const form = { ...formOf(SHEET), label: ' ', vatPercent: '2,55', penaltyCapPercent: '101', durationDays: '0', orderToStartDate: '2027-02-30', warrantyMonths: '1.5' };
    expect(factsOf(form)).toEqual({ wrong: ['label', 'durationDays', 'orderToStartDate', 'vatPermille', 'penaltyCapPermille', 'warrantyMonths'] });
  });
});

describe('the market sheet (docs/28, screen 1)', () => {
  it('says there is none yet, and creates one with every fact — no expectedUpdatedAt, rates in thousandths, empty ones null', async () => {
    mock.onGet(URL).replyOnce(200, null).onGet(URL).reply(200, SHEET);
    mock.onPut(URL).reply(201, SHEET);
    renderWithProviders(<MarketSheet worksiteId="ws-1" />);
    expect(await screen.findByText('Pas encore de fiche du marché')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remplir la fiche' }));
    type('Intitulé du marché', '  Voiries  ');
    type('TVA', '19');
    type('Retenue de garantie', '2,5');
    type('Pénalité par jour de retard : 1 / …', '2000');
    save();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toEqual({
      label: 'Voiries',
      tenderNumber: null,
      lot: null,
      durationDays: null,
      orderToStartDate: null,
      vatPermille: 190,
      retentionPermille: 25,
      performanceBondPermille: null,
      penaltyPerDayDivisor: 2000,
      penaltyCapPermille: null,
      warrantyMonths: null,
      priceRevision: null,
    });
    // Read again: the sheet as stored.
    expect(await screen.findByText('Aménagement des voiries communales')).toBeTruthy();
    // Never its amounts: a read apart, under budget:read.
    expect(mock.history.get.some((call) => call.url?.includes('/amounts'))).toBe(false);
  });

  it('shows the facts as read, a file-derived label as plain text, and no button without contract:manage', async () => {
    held.granted = new Set([Permission.CONTRACT_READ]);
    mock.onGet(URL).reply(200, { ...SHEET, label: HOSTILE });
    renderWithProviders(<MarketSheet worksiteId="ws-1" />);
    expect(await screen.findByText(HOSTILE)).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('19 %')).toBeTruthy();
    expect(screen.getByText('2,5 %')).toBeTruthy();
    expect(screen.getByText('1/2 000 du montant par jour')).toBeTruthy();
    expect(screen.getByText('120 jours')).toBeTruthy();
    expect(screen.getByText('Pas encore donné')).toBeTruthy();
    expect(screen.getByText('Prix fermes')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Modifier' })).toBeNull();
  });

  it('changes it against the facts’ date as read, an emptied field cleared', async () => {
    mock.onGet(URL).reply(200, SHEET);
    mock.onPut(URL).reply(200, SHEET);
    renderWithProviders(<MarketSheet worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }));
    type('Lot', '');
    type('Ordre de service de commencer', '2027-02-01');
    save();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ expectedUpdatedAt: SHEET.updatedAt, lot: null, orderToStartDate: '2027-02-01', label: SHEET.label, vatPermille: 190 });
  });

  it('sends the date of the copy it was opened on, even when the sheet is read again meanwhile — 409, never written over', async () => {
    mock.onGet(URL).reply(200, SHEET);
    mock.onPut(URL).reply(200, SHEET);
    const { queryClient } = renderWithProviders(<MarketSheet worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }));
    // Someone else's change, read while the form is open (the focus back).
    await act(async () => {
      queryClient.setQueryData(contractKeys.sheet('ws-1'), { ...SHEET, lot: 'Lot 3', updatedAt: '2026-12-08T11:00:00.000Z' });
      // The cache tells its readers on the next tick: the card behind shows it before the click.
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByText('Lot 3')).toBeTruthy();
    save();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ expectedUpdatedAt: SHEET.updatedAt, lot: 'Lot 2' });
  });

  it('sends nothing typed wrong, and says where', async () => {
    mock.onGet(URL).reply(200, SHEET);
    renderWithProviders(<MarketSheet worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }));
    type('Intitulé du marché', '   ');
    type('TVA', '2,55');
    save();
    expect(within(dialog()).getByText('L’intitulé est obligatoire.')).toBeTruthy();
    expect(within(dialog()).getByText('Un pourcentage de 0 à 100, une décimale au plus.')).toBeTruthy();
    expect(sent()).toEqual([]);
  });

  it('puts the API’s refusal of a field under that field', async () => {
    mock.onGet(URL).reply(200, SHEET);
    mock.onPut(URL).reply(400, { message: 'x', errors: [{ field: 'vatPermille', code: 'form.errors.max', message: 'x' }] });
    renderWithProviders(<MarketSheet worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }));
    save();
    expect(await within(dialog()).findByText('Un pourcentage de 0 à 100, une décimale au plus.')).toBeTruthy();
    // Typed again: the refusal of the form as sent goes.
    type('TVA', '18');
    expect(within(dialog()).queryByText('Un pourcentage de 0 à 100, une décimale au plus.')).toBeNull();
  });

  it('changed meanwhile (409 stale): closes, says so, and reads the sheet again — never writes over it', async () => {
    mock.onGet(URL).replyOnce(200, SHEET).onGet(URL).reply(200, { ...SHEET, lot: 'Lot 3', updatedAt: '2026-12-08T11:00:00.000Z' });
    mock.onPut(URL).reply(409, { message: 'x', errors: [{ field: 'expectedUpdatedAt', code: 'form.errors.stale', message: 'x' }] });
    renderWithProviders(<MarketSheet worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }));
    save();
    expect(await screen.findByText('Quelqu’un a modifié la fiche entre-temps : rien n’a été écrit. Voici la fiche actuelle, refaites vos changements dessus.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText('Lot 3')).toBeTruthy();
    expect(sent()).toHaveLength(1);
  });

  it('says a completed worksite’s sheet no longer changes (409)', async () => {
    mock.onGet(URL).reply(200, SHEET);
    mock.onPut(URL).reply(409, { message: 'x', errors: [{ field: 'worksiteId', code: 'form.errors.worksiteCompleted', message: 'x' }] });
    renderWithProviders(<MarketSheet worksiteId="ws-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Modifier' }));
    save();
    expect(await within(dialog()).findByText('Ce chantier est terminé : sa fiche du marché ne change plus.')).toBeTruthy();
    expect(within(dialog()).queryByText('L’enregistrement a échoué. Réessayez.')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
