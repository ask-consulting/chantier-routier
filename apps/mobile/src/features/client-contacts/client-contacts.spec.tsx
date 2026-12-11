import AsyncStorage from '@react-native-async-storage/async-storage';
import { ClientType, Permission, type IClient } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import type { ReactElement } from 'react';
import ClientContactsRoute from '@/app/client-contacts';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { forgetAccount, keep, reopen } from '@/shared/offline/device-store';
import { keptRaw } from '@/test/kept-raw';
import { resetMocks, searchParams } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { isClientContacts, mailLink, telLink } from './model';
import { readContacts } from './storage';
import { ClientContactsScreen } from './ui/client-contacts-screen';

// The route's redirect, seen as a text: the shared setup has no Redirect.
jest.mock('expo-router', () => {
  const mocks = jest.requireActual<typeof import('@/test/mocks')>('@/test/mocks');
  const { Text } = jest.requireActual<typeof import('react-native')>('react-native');
  return { router: mocks.router, Link: 'Link', useLocalSearchParams: () => mocks.searchParams, Redirect: ({ href }: { href: string }) => <Text>{`redirect ${href}`}</Text> };
});
const mockOpenURL = jest.fn();
jest.mock('expo-linking', () => ({ ...jest.requireActual('expo-linking'), openURL: (url: string) => mockOpenURL(url) }));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const WS = '00000000-0000-4000-8000-00000000a001';
const CLIENT = '00000000-0000-4000-8000-00000000c001';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn', locale: null };

/** As the API answers: an address, an organization, a field it may add one day — none may reach the phone. */
const client = {
  id: CLIENT,
  organizationId: 'org-1',
  type: ClientType.LEGAL_ENTITY,
  firstName: null,
  lastName: null,
  legalName: 'Commune de Sfax',
  displayName: 'Commune de Sfax',
  billingAddress: { line1: '12 rue Habib Thameur', line2: null, postalCode: '3000', city: 'Sfax', country: 'TN' },
  notes: 'Payeur lent, 30 000 DT impayés',
  contacts: [
    { id: 'k2', firstName: 'Hela', lastName: 'Trabelsi', position: 'Secrétaire générale', mobilePhone: '+216 98-123-456', landlinePhone: '74 400 100', email: 'hela@sfax.tn', isPrimary: false, iban: 'TN59 1000' },
    { id: 'k1', firstName: 'Karim', lastName: 'Jaziri', position: 'Directeur technique', mobilePhone: '123;x', landlinePhone: 'javascript:alert(1)', email: 'karim@sfax.tn?bcc=x@y.tn', isPrimary: true },
  ],
} as unknown as IClient;
const grant = (permissions: Permission[]) => ({ accesses: [{ profileId: 'p1', profileName: 'Chef', permissions, allWorksites: false, worksiteIds: [WS] }] });

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  mockOpenURL.mockReset();
  await AsyncStorage.clear();
  reopen(ME.id);
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ, Permission.CLIENT_READ]));
  api.onGet(`${BASE}/worksites/${WS}`).reply(200, { id: WS, code: 'RN7', name: 'RN7 nord', clientId: CLIENT, client: { id: CLIENT, displayName: 'Commune de Sfax' } });
  api.onGet(`${BASE}/clients/${CLIENT}`).reply(200, client);
});
afterEach(() => {
  api.restore();
  renewals.restore();
  jest.restoreAllMocks();
});

async function open(node: ReactElement = <ClientContactsScreen worksiteId={WS} />) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SessionProvider>
        <I18nProvider accountLocale="fr" known>
          {node}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}
const asked = () => api.history.get.filter((request) => request.url?.includes('/clients/') || request.url?.includes('/worksites/'));
const raw = async () => JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()));
const kept = async () => {
  const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.includes('client-contacts'));
  return (await AsyncStorage.multiGet(keys)).map(([, value]) => JSON.parse(value ?? 'null'));
};

describe('the worksite client’s contacts — whom to call', () => {
  it('the primary first, each with role and numbers; the client named, its address never', async () => {
    const view = await open();
    expect(await screen.findByText('\u2068Karim Jaziri\u2069')).toBeTruthy();
    expect(screen.getByText('\u2068Commune de Sfax\u2069')).toBeTruthy();
    expect(screen.getByText('Principal')).toBeTruthy();
    expect(screen.getByText('\u2068Secrétaire générale\u2069')).toBeTruthy();
    const names = screen.getAllByText(/^\u2068(Karim|Hela)/).map((node) => node.props.children);
    expect(names).toEqual(['\u2068Karim Jaziri\u2069', '\u2068Hela Trabelsi\u2069']);
    expect(screen.queryByText(/Habib Thameur|3000|impayés/)).toBeNull();
    await view.unmount();
  });

  it('only the listed fields kept: the raw storage holds them and nothing else', async () => {
    // A clock whose `savedAt` holds « 3000 »: an amount is matched as a whole number, never inside one.
    jest.spyOn(Date, 'now').mockReturnValue(1797013000123);
    const view = await open();
    expect(await screen.findByText('\u2068Karim Jaziri\u2069')).toBeTruthy();
    await waitFor(async () => expect(await kept()).toHaveLength(1));
    const [shelf] = await kept();
    expect(Object.keys(shelf.value).sort()).toEqual(['clientName', 'contacts']);
    for (const contact of shelf.value.contacts) {
      expect(Object.keys(contact).sort()).toEqual(['email', 'id', 'isPrimary', 'landlinePhone', 'mobilePhone', 'name', 'position']);
    }
    expect(await raw()).not.toMatch(/(?<!\d)(?:3000)(?!\d)|Habib Thameur|impayés|TN59|org-1|billingAddress|legalName|iban|notes/);
    await view.unmount();
  });

  it('a valid number calls, a valid address writes — built from the number’s digits, the address encoded', async () => {
    const view = await open();
    await fireEvent.press(await screen.findByLabelText('Appeler \u2068Hela Trabelsi\u2069 sur son mobile'));
    expect(mockOpenURL).toHaveBeenLastCalledWith('tel:+21698123456');
    await fireEvent.press(screen.getByLabelText('Appeler \u2068Hela Trabelsi\u2069 sur son fixe'));
    expect(mockOpenURL).toHaveBeenLastCalledWith('tel:74400100');
    await fireEvent.press(screen.getByLabelText('Écrire à \u2068Hela Trabelsi\u2069'));
    expect(mockOpenURL).toHaveBeenLastCalledWith('mailto:hela@sfax.tn');
    await view.unmount();
  });

  it('a trapped number or address: shown as text, no button', async () => {
    const view = await open();
    expect(await screen.findByText('Mobile : \u2068123;x\u2069')).toBeTruthy();
    expect(screen.getByText('Fixe : \u2068javascript:alert(1)\u2069')).toBeTruthy();
    expect(screen.queryByLabelText(/Karim Jaziri\u2069 sur son/)).toBeNull();
    expect(screen.queryByLabelText('Écrire à \u2068Karim Jaziri\u2069')).toBeNull();
    await view.unmount();
  });

  it('offline: the list last read, said so — gone with the account', async () => {
    const first = await open();
    expect(await screen.findByText('\u2068Karim Jaziri\u2069')).toBeTruthy();
    await first.unmount();
    api.onGet(`${BASE}/worksites/${WS}`).networkError();
    const offline = await open();
    expect(await screen.findByText(/^Hors réseau : contacts lus/)).toBeTruthy();
    expect(screen.getByText('\u2068Karim Jaziri\u2069')).toBeTruthy();
    await offline.unmount();
    await forgetAccount(ME.id);
    expect(await raw()).not.toContain('Karim');
  });

  it('client:read taken away: nothing asked, and what was kept for the worksite goes at the next opening', async () => {
    const first = await open();
    expect(await screen.findByText('\u2068Karim Jaziri\u2069')).toBeTruthy();
    await first.unmount();
    const before = asked().length;
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.WORKSITE_READ]));
    const view = await open();
    expect(await screen.findByText('Vous ne voyez pas les contacts du client de ce chantier.')).toBeTruthy();
    await waitFor(async () => expect(await raw()).not.toContain('Karim'));
    expect(asked()).toHaveLength(before);
    await view.unmount();
  });

  it('without worksite:read on the worksite: said, nothing asked', async () => {
    api.onGet(`${BASE}/me/access`).reply(200, grant([Permission.CLIENT_READ]));
    const view = await open();
    expect(await screen.findByText('Vous ne voyez pas les contacts du client de ce chantier.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked()).toEqual([]);
    await view.unmount();
  });

  it('a client id that is not one: never put in a path, said not read', async () => {
    api.onGet(`${BASE}/worksites/${WS}`).reply(200, { id: WS, clientId: '../me', client: { id: '../me', displayName: 'x' } });
    const view = await open();
    expect(await screen.findByText('Les contacts n’ont pas pu être lus.')).toBeTruthy();
    expect(api.history.get.filter((request) => request.url?.includes('/clients'))).toEqual([]);
    await view.unmount();
  });

  it('a worksite without a client: said, the clients never asked', async () => {
    api.onGet(`${BASE}/worksites/${WS}`).reply(200, { id: WS, clientId: null, client: null });
    const view = await open();
    expect(await screen.findByText('Ce chantier n’a pas de client.')).toBeTruthy();
    expect(api.history.get.filter((request) => request.url?.includes('/clients/'))).toEqual([]);
    await view.unmount();
  });

  it.each(['../me', 'RN7', `${WS}/x`])('a link with « %s » for a worksite: home, nothing read nor kept', async (bad) => {
    searchParams.worksite = bad;
    const view = await open(<ClientContactsRoute />);
    expect(await screen.findByText('redirect /')).toBeTruthy();
    expect(asked()).toEqual([]);
    await expect(keep(ME.id, `client-contacts.${bad}`, { clientName: 'x', contacts: [] })).rejects.toThrow('no purge knows of');
    await keptRaw(ME.id, `client-contacts.${bad}`, { clientName: 'x', contacts: [] });
    expect(await readContacts(ME.id, bad)).toBeNull();
    await view.unmount();
  });
});

describe('the links, built — never a field opened as it is', () => {
  it.each([
    ['+216 98 123 456', 'tel:+21698123456'],
    ['74-400-100', 'tel:74400100'],
    ['123;x', null],
    ['javascript:alert(1)', null],
    ['tel:123456', null],
    ['12 34 56#', null],
    ['+', null],
    ['(74) 400 100', 'tel:74400100'],
    ['74.400.100', 'tel:74400100'],
    ['74 400 100 poste 12', null],
  ])('tel « %s » → %s', (phone, link) => expect(telLink(phone)).toBe(link));
  it.each([
    ['hela@sfax.tn', 'mailto:hela@sfax.tn'],
    ['  hela@sfax.tn ', 'mailto:hela@sfax.tn'],
    ['h.b+chantier@sfax.tn', 'mailto:h.b%2Bchantier@sfax.tn'],
    ['karim@sfax.tn?bcc=x@y.tn', null],
    ['a@b.tn,c@d.tn', null],
    ['javascript:alert(1)//@x.tn', null],
    ['pas une adresse', null],
  ])('mailto « %s » → %s', (email, link) => expect(mailLink(email)).toBe(link));
  it('the « @ » kept as it is — one and only one, between the encoded local part and the domain', () => {
    const link = mailLink('hela@sfax.tn')!;
    expect(link).toContain('@');
    expect(link.split('@')).toEqual(['mailto:hela', 'sfax.tn']);
  });
});

describe('contacts read back from the phone', () => {
  const contact = { id: 'k1', name: 'Karim', position: null, mobilePhone: null, landlinePhone: null, email: null, isPrimary: true };
  it('as the app writes them: shown', () => expect(isClientContacts({ clientName: 'C', contacts: [contact] })).toBe(true));
  it.each([
    ['an address slipped in', { clientName: 'C', contacts: [contact], billingAddress: {} }],
    ['a field slipped into a contact', { clientName: 'C', contacts: [{ ...contact, iban: 'x' }] }],
    ['a contact out of shape', { clientName: 'C', contacts: [{ ...contact, isPrimary: 'yes' }] }],
  ])('%s: not shown', (_what, value) => expect(isClientContacts(value)).toBe(false));
});
