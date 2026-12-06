import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { SessionProvider, useSession } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { ChangePasswordScreen } from './ui/change-password-screen';

/**
 * The password changed, through the real session: the API ended every session,
 * and the phone ends its own as a sign-out the person chose — everything of
 * the account leaves, never as an « expired » session that keeps what it had.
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

let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).replyOnce(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300, user: ME });
  api.onGet(`${BASE}/auth/me`).reply(200, ME);
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

function SignedIn() {
  const { status } = useSession();
  return status === 'signed-in' ? <ChangePasswordScreen /> : null;
}

async function change(onLeaving: jest.Mock, onEnded: jest.Mock) {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  await render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider onLeaving={onLeaving} onEnded={onEnded}>
        <I18nProvider accountLocale="fr" known>
          <SignedIn />
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
  await fireEvent.changeText(await screen.findByLabelText('Mot de passe actuel'), 'Ancien#2026x');
  await fireEvent.changeText(screen.getByLabelText('Nouveau mot de passe'), 'Nouveau#2026x');
  await fireEvent.changeText(screen.getByLabelText('Confirmez le nouveau mot de passe'), 'Nouveau#2026x');
  await fireEvent.press(screen.getByText('Changer le mot de passe'));
}

it('once changed, ends the session here as a sign-out: everything of the account leaves', async () => {
  api.onPost(`${BASE}/auth/change-password`).reply(204);
  // Every session is revoked at the API: whatever this phone asks next is refused.
  renewals.onPost(`${BASE}/auth/logout`).reply(401, {});
  renewals.onPost(`${BASE}/auth/refresh`).reply(401, {});
  const calls: string[] = [];
  const onLeaving = jest.fn((what: string) => void calls.push(`leaving:${what}`));
  const onEnded = jest.fn((reason: string) => void calls.push(`ended:${reason}`));

  await change(onLeaving, onEnded);

  await waitFor(() => expect(onEnded).toHaveBeenCalled());
  expect(calls).toEqual(['leaving:sign-out', 'ended:signed-out']);
  expect(onEnded).toHaveBeenCalledWith('signed-out', 'u1');
  expect(mockStore.has('chantia.session.refresh')).toBe(false);
});

it('a wrong current password leaves the session as it was', async () => {
  api.onPost(`${BASE}/auth/change-password`).reply(401, {});
  const onLeaving = jest.fn();
  const onEnded = jest.fn();

  await change(onLeaving, onEnded);

  expect(await screen.findByText('Le mot de passe actuel n’est pas le bon.')).toBeTruthy();
  expect(onLeaving).not.toHaveBeenCalled();
  expect(onEnded).not.toHaveBeenCalled();
  // Never renewed on this 401: the answer, not the session.
  expect(renewals.history.post.filter((request) => request.url?.endsWith('/auth/refresh'))).toHaveLength(1);
  expect(mockStore.get('chantia.session.refresh')).toBe('refresh-1');
});
