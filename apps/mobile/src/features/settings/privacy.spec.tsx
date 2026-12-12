import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import appJson from '../../../app.json';
import arLocale from '../../../locales/ar.json';
import frLocale from '../../../locales/fr.json';
import { ROLL_CALL_POSITION_READY } from '@/features/attendance/position/ready';
import { SessionProvider } from '@/features/session/session-provider';
import { apiClient, sessionClient } from '@/shared/api/http-client';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { MESSAGES } from '@/shared/i18n/i18n';
import { Locale } from '@chantia/shared';
import { resetMocks, router } from '@/test/mocks';
import { goOnline } from '@/test/network';
import { PRIVACY_CONTACT, PrivacyScreen } from './ui/privacy-screen';
import { SettingsScreen } from './ui/settings-screen';

const mockOpenURL = jest.fn(async (_url: string) => true);
jest.mock('expo-linking', () => ({ ...jest.requireActual('expo-linking'), openURL: (url: string) => mockOpenURL(url) }));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));

const BASE = 'https://api.test';
let api: MockAdapter;
let renewals: MockAdapter;
beforeEach(async () => {
  resetMocks();
  mockOpenURL.mockClear();
  await AsyncStorage.clear();
  goOnline();
  api = new MockAdapter(apiClient);
  renewals = new MockAdapter(sessionClient);
  mockStore.clear();
  mockStore.set('chantia.session.refresh', 'refresh-0');
  renewals.onPost(`${BASE}/auth/refresh`).reply(200, { accessToken: 'access-1', refreshToken: 'refresh-1', expiresIn: 300 });
  api.onGet(`${BASE}/auth/me`).reply(200, { id: 'u1', firstName: 'Sami', lastName: 'T.', email: 'sami@b.tn', locale: null });
});
afterEach(() => {
  api.restore();
  renewals.restore();
});

async function open(ui: React.ReactElement, locale: 'fr' | 'ar' = 'fr') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <I18nProvider accountLocale={locale} known>
          {ui}
        </I18nProvider>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

/** Every text of the screen, in one language. */
const texts = (locale: Locale): string[] => {
  const walk = (value: unknown): string[] => (typeof value === 'string' ? [value] : Object.values(value as object).flatMap(walk));
  return walk(MESSAGES[locale].privacy);
};

describe('« Confidentialité »', () => {
  it('is in « Mon compte », behind no flag, and leads to its screen', async () => {
    const view = await open(<SettingsScreen />);
    await fireEvent.press(await screen.findByText('Confidentialité'));
    expect(router.push).toHaveBeenCalledWith('/settings/privacy');
    await view.unmount();
  });

  it('says what the app reads, where it goes, how long, and whom to write to', async () => {
    const view = await open(<PrivacyScreen />);
    for (const title of ['Ce que l’app lit', 'Où ça va', 'Sur ce téléphone', 'Combien de temps', 'Vos droits']) {
      expect(screen.getByText(title)).toBeTruthy();
    }
    expect(screen.getByText(/une seule fois, à la validation du pointage, pour voir si vous êtes près du chantier/)).toBeTruthy();
    await fireEvent.press(screen.getByText(`Écrire à ${PRIVACY_CONTACT}`));
    expect(mockOpenURL).toHaveBeenCalledWith(`mailto:${PRIVACY_CONTACT}`);
    await view.unmount();
  });

  it('promises only what is done: names are not hidden from the server’s errors, a photo’s hidden data is taken out', () => {
    const fr = texts(Locale.FRENCH).join(' ');
    expect(fr).toContain('Sentry, sans contenu de requête ni compte : les e-mails, numéros et identifiants sont masqués');
    expect(fr).not.toMatch(/noms[^.]*masqués/);
    expect(fr).toContain('le serveur en retire les informations cachées');
    expect(fr).toContain('3 ans après la fin de l’utilisation de Chantia par votre entreprise, puis rendues anonymes');
  });

  it('in tounsi', async () => {
    const view = await open(<PrivacyScreen />, 'ar');
    expect(await screen.findByText('شنوّة تقرا التطبيقة')).toBeTruthy();
    expect(screen.getByText(/مرّة وحدة برك، وقت اللي تصادق على الحضور/)).toBeTruthy();
    await view.unmount();
  });

  it('names no provider but those of docs/ — Render, Supabase, Sentry, Brevo', () => {
    // In tounsi, every Latin word is a name: none but these.
    const latin = new Set(texts(Locale.ARABIC).join(' ').replace(/\{\w+\}/g, '').match(/[A-Za-z]+/g) ?? []);
    expect([...latin].sort()).toEqual(['API', 'Brevo', 'Chantia', 'Render', 'Sentry', 'Supabase']);
    const providers = (locale: Locale) => ['Render', 'Supabase', 'Sentry', 'Brevo'].filter((name) => texts(locale).join(' ').includes(name));
    expect(providers(Locale.FRENCH)).toEqual(['Render', 'Supabase', 'Sentry', 'Brevo']);
    expect(providers(Locale.ARABIC)).toEqual(['Render', 'Supabase', 'Sentry', 'Brevo']);
  });

  it('says only what the binary does: no microphone, no position in the background, no backup', () => {
    const { android, plugins } = appJson.expo;
    expect(plugins).toContainEqual(['expo-image-picker', expect.objectContaining({ microphonePermission: false, photosPermission: false })]);
    expect(plugins).toContainEqual(['expo-location', expect.objectContaining({ isIosBackgroundLocationEnabled: false, isAndroidBackgroundLocationEnabled: false })]);
    expect(android.allowBackup).toBe(false);
    // No Face ID: the app never asks for it, so it never declares it.
    expect(plugins).toContainEqual(['expo-secure-store', expect.objectContaining({ faceIDPermission: false })]);
    expect(android.blockedPermissions).toContain('android.permission.ACCESS_BACKGROUND_LOCATION');
  });

  it('the camera is asked for in French and in tounsi on iOS — the photos never are, nor the position while its flag is closed', () => {
    for (const locale of [frLocale, arLocale]) {
      expect(Object.keys(locale.ios).sort()).toEqual(['NSCameraUsageDescription', ...(ROLL_CALL_POSITION_READY ? ['NSLocationWhenInUseUsageDescription'] : [])]);
    }
  });
});
