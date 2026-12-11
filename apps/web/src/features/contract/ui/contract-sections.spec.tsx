import { cleanup, screen, waitFor, within } from '@testing-library/react';
import MockAdapter from 'axios-mock-adapter';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContractItemOrigin, Permission, type IContractItem, type IContractSection } from '@chantia/shared';
import { apiClient } from '@/shared/api/http-client';
import { renderWithProviders } from '@/test/render';

/** The rights held, on this worksite only: another one's open nothing here. */
let granted = new Set<Permission>();
vi.mock('@/features/auth', () => ({
  usePermission: (permission: Permission, worksiteId?: string) => worksiteId === 'ws-1' && granted.has(permission),
  useAccessGrant: () => ({}),
}));
import { contractKeys } from '../api/contract.api';
import { useForgetContractWhenDenied } from '../api/contract.queries';
import { bySection } from '../model/contract-display';
import { ContractItems } from './contract-items';

const SECTIONS_URL = '/worksites/ws-1/contract-sections';
const item = (id: string, number: string, label: string, sectionId: string | null): IContractItem => ({
  id, worksiteId: 'ws-1', number, label, unit: 'm3', contractQuantity: 10, origin: ContractItemOrigin.CONTRACT,
  sectionId, position: 1, allocated: 0, overAllocated: false, done: 0,
});
/** In the API's order — « 2 » before « 1 » on purpose: the screen keeps it, never sorts. */
const SECTIONS: IContractSection[] = [
  { id: 'sec-2', number: '2', label: 'Chaussée', position: 1 },
  { id: 'sec-1', number: '1', label: 'Terrassements', position: 2 },
  { id: 'sec-0', number: null, label: 'التشوير', position: 3 },
];
const ITEMS = [
  item('i-1', '1.1', 'Déblais', 'sec-1'),
  item('i-2', '2.1', 'Couche de base', 'sec-2'),
  item('i-3', '9.9', 'Article sans chapitre', null),
  item('i-4', '2.2', 'Enrobés', 'sec-2'),
  item('i-5', '7.1', 'Chapitre inconnu', 'sec-gone'),
];

let mock: MockAdapter;
beforeEach(() => {
  granted = new Set([Permission.CONTRACT_READ]);
  mock = new MockAdapter(apiClient);
  mock.onGet('/worksites/ws-1/contract-items').reply(200, ITEMS);
});
afterEach(() => {
  mock.restore();
  cleanup();
});

const rowTexts = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map((row) => row.textContent ?? '');

describe('the schedule laid out by chapter (docs/28)', () => {
  it('heads each chapter in the API’s order, its items under it in theirs; the rest « Hors chapitre », last', async () => {
    mock.onGet(SECTIONS_URL).reply(200, SECTIONS);
    renderWithProviders(<ContractItems worksiteId="ws-1" />);
    await waitFor(() => expect(screen.getAllByRole('columnheader', { name: /Chaussée|Terrassements|Hors chapitre/ })).toHaveLength(3));
    const rows = rowTexts();
    const at = (text: string) => rows.findIndex((row) => row.includes(text));
    expect(at('Chaussée')).toBeLessThan(at('Couche de base'));
    expect(at('Couche de base')).toBeLessThan(at('Enrobés'));
    expect(at('Enrobés')).toBeLessThan(at('Terrassements'));
    expect(at('Terrassements')).toBeLessThan(at('Déblais'));
    expect(at('Déblais')).toBeLessThan(at('Hors chapitre'));
    expect(at('Hors chapitre')).toBeLessThan(at('Article sans chapitre'));
    expect(at('Hors chapitre')).toBeLessThan(at('Chapitre inconnu'));
    // A chapter with no item: no heading over nothing.
    expect(screen.queryByText(/التشوير/)).toBeNull();
  });

  it('isolates a chapter’s title, its number left to right beside it', async () => {
    mock.onGet(SECTIONS_URL).reply(200, SECTIONS);
    renderWithProviders(<ContractItems worksiteId="ws-1" />);
    const heading = await screen.findByRole('columnheader', { name: /Chaussée/ });
    expect(heading.textContent).toBe('2 \u2068Chaussée\u2069');
    expect(within(heading).getByText('2').getAttribute('dir')).toBe('ltr');
  });

  it('without contract:read on this worksite: neither the schedule nor its chapters asked — access refused', async () => {
    granted = new Set();
    renderWithProviders(<ContractItems worksiteId="ws-1" />);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
    expect(mock.history.get).toEqual([]);
    expect(screen.queryByText('Déblais')).toBeNull();
  });

  it('contract:read taken away while open: the schedule and its chapters leave the cache at once, nothing asked again', async () => {
    mock.onGet(SECTIONS_URL).reply(200, SECTIONS);
    const view = renderWithProviders(<ContractItems worksiteId="ws-1" />);
    await screen.findByRole('columnheader', { name: /Chaussée/ });
    const asked = mock.history.get.length;
    granted = new Set();
    view.rerender(<ContractItems worksiteId="ws-1" />);
    expect(await screen.findByText('Accès refusé')).toBeTruthy();
    expect(view.queryClient.getQueryData(contractKeys.items('ws-1'))).toBeUndefined();
    expect(view.queryClient.getQueryData(contractKeys.sections('ws-1'))).toBeUndefined();
    expect(mock.history.get).toHaveLength(asked);
  });

  it('no chapter on the worksite, or the chapters unread: the flat list, no heading', async () => {
    mock.onGet(SECTIONS_URL).reply(500);
    renderWithProviders(<ContractItems worksiteId="ws-1" />);
    await screen.findByText('Déblais');
    await waitFor(() => expect(mock.history.get.map((request) => request.url)).toContain(SECTIONS_URL));
    expect(screen.queryByText('Hors chapitre')).toBeNull();
    expect(rowTexts()).toHaveLength(ITEMS.length);
  });
});

describe('useForgetContractWhenDenied — the screen that stays', () => {
  function Screen({ allowed }: { allowed: boolean }) {
    useForgetContractWhenDenied(allowed);
    return null;
  }

  it('contract:read held nowhere: everything read under it goes, on every worksite; the rest of the cache stays', () => {
    const view = renderWithProviders(<Screen allowed />);
    const cache = view.queryClient;
    cache.setQueryDefaults(['contract'], { gcTime: Infinity });
    cache.setQueryData(contractKeys.items('ws-1'), ITEMS);
    cache.setQueryData(contractKeys.items('ws-2'), ITEMS);
    cache.setQueryData(contractKeys.sections('ws-2'), SECTIONS);
    cache.setQueryData(contractKeys.sheet('ws-1'), { read: true });
    cache.setQueryData(contractKeys.amounts('ws-1'), { read: true });
    cache.setQueryData(contractKeys.quantities('ws-1', 't-1'), [{ read: true }]);
    cache.setQueryData(contractKeys.shares('t-1'), [{ read: true }]);
    cache.setQueryData(contractKeys.corrections('q-1'), [{ read: true }]);
    cache.setQueryData(contractKeys.linear('ws-1', 1), { read: true });
    // Not the contract's: stays.
    cache.setQueryDefaults(['my-worksites'], { gcTime: Infinity });
    cache.setQueryData(['my-worksites'], [{ kept: true }]);
    view.rerender(<Screen allowed />);
    expect(cache.getQueryData(contractKeys.items('ws-1'))).toEqual(ITEMS);
    view.rerender(<Screen allowed={false} />);
    expect(cache.getQueryData(contractKeys.items('ws-1'))).toBeUndefined();
    expect(cache.getQueryData(contractKeys.items('ws-2'))).toBeUndefined();
    expect(cache.getQueryData(contractKeys.sections('ws-2'))).toBeUndefined();
    for (const key of [contractKeys.sheet('ws-1'), contractKeys.amounts('ws-1'), contractKeys.quantities('ws-1', 't-1'), contractKeys.shares('t-1'), contractKeys.corrections('q-1'), contractKeys.linear('ws-1', 1)]) {
      expect(cache.getQueryData(key), key.join('/')).toBeUndefined();
    }
    expect(cache.getQueryData(['my-worksites'])).toEqual([{ kept: true }]);
  });
});

describe('bySection', () => {
  it('never sorts: the API’s order of chapters, each item’s own order kept', () => {
    const groups = bySection(ITEMS, SECTIONS);
    expect(groups.map((group) => group.section?.id ?? null)).toEqual(['sec-2', 'sec-1', null]);
    expect(groups[0]!.items.map((one) => one.id)).toEqual(['i-2', 'i-4']);
    expect(groups[2]!.items.map((one) => one.id)).toEqual(['i-3', 'i-5']);
  });

  it('no chapter: one group, the list as it came', () => {
    expect(bySection(ITEMS, [])).toEqual([{ section: null, items: ITEMS }]);
  });
});
