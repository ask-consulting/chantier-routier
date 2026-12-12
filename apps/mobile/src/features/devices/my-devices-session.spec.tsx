import type { ISessionDevice } from '@chantia/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { MyDevicesScreen } from './my-devices-screen';

/**
 * Signing this phone out from « Mes appareils », through the real session —
 * no `useSession` stand-in: it must be the ordinary sign-out, from first to last.
 */
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
const ME = { id: 'u1', firstName: 'Amel', lastName: 'Ben Salah', email: 'amel@b.tn' };
const here: ISessionDevice = {
  id: '11111111-1111-4111-8111-111111111111',
  client: 'chantia',
  system: 'android',
  organizationName: 'Ellouze BTP',
  since: new Date(Date.now() - 86_400_000).toISOString(),
  lastActiveAt: new Date(Date.now() - 60_000).toISOString(),
  current: true,
};
const laptop: ISessionDevice = { ...here, id: '22222222-2222-4222-8222-222222222222', client: 'chrome', system: 'windows', current: false };

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

function SignedIn() {
  const { status } = useSession();
  return status === 'signed-in' ? <MyDevicesScreen /> : null;
}

it('signs this phone out the ordinary way: stopped first, then ended as the person chose', async () => {
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300, user: ME });
  renewals.onPost(`${BASE}/auth/logout/session`).reply(204);
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
  api.onGet(`${BASE}/auth/sessions`).reply(200, [here, laptop]);
  api.onDelete(new RegExp('/auth/sessions/')).reply(204);

  const calls: string[] = [];
  const onLeaving = jest.fn((what: string) => {
    calls.push(`leaving:${what}`);
    // Nothing asked of the API about this session yet.
    expect(renewals.history.post.filter((request) => request.url?.endsWith('/auth/logout/session'))).toHaveLength(0);
  });
  const onEnded = jest.fn((reason: string) => void calls.push(`ended:${reason}`));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });

  await render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider onLeaving={onLeaving} onEnded={onEnded}>
        <I18nProvider accountLocale="fr" known>
          <SignedIn />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );

  await fireEvent.press(await screen.findByLabelText('Déconnecter Chantia mobile · Android'));
  await fireEvent.press(screen.getByText('Oui, déconnecter'));

  await waitFor(() => expect(onEnded).toHaveBeenCalled());
  expect(calls).toEqual(['leaving:sign-out', 'ended:signed-out']);
  expect(onEnded).toHaveBeenCalledWith('signed-out', 'u1');
  // The session ended by the sign-out itself, never by a revocation first.
  expect(api.history.delete).toHaveLength(0);
  expect(renewals.history.post.filter((request) => request.url?.endsWith('/auth/logout/session'))).toHaveLength(1);
  expect(mockStore.has('chantia.session.refresh')).toBe(false);
});
