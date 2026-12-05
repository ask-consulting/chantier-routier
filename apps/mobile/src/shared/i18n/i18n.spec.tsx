import { Locale, missingKeys } from '@chantia/shared';
import { render, screen, waitFor } from '@testing-library/react-native';
import * as Updates from 'expo-updates';
import { DevSettings, I18nManager, Text } from 'react-native';
import { applyDirection } from './direction';
import { resolveLocale, translate } from './i18n';
import { I18nProvider, useI18n } from './i18n-provider';
import { ar } from './messages/ar';
import { fr } from './messages/fr';

jest.mock('expo-updates', () => ({ reloadAsync: jest.fn(async () => undefined) }));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));

let rtl = false;
beforeEach(() => {
  rtl = false;
  Object.defineProperty(I18nManager, 'isRTL', { get: () => rtl, configurable: true });
  jest.spyOn(I18nManager, 'allowRTL').mockImplementation(() => undefined);
  jest.spyOn(I18nManager, 'forceRTL').mockImplementation((value: boolean) => {
    rtl = value;
  });
  jest.spyOn(DevSettings, 'reload').mockImplementation(() => undefined);
  (Updates.reloadAsync as jest.Mock).mockReset().mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('the phone’s messages', () => {
  // Fails the CI when a key is in one language and not the other.
  it('say the same keys in French and in Arabic', () => {
    expect(missingKeys(fr, ar)).toEqual({ onlyInFirst: [], onlyInSecond: [] });
  });
});

describe('the language spoken', () => {
  it('is the account’s choice, then the phone’s, then French', () => {
    expect(resolveLocale('ar', 'fr')).toBe(Locale.ARABIC);
    expect(resolveLocale(null, 'ar')).toBe(Locale.ARABIC);
    expect(resolveLocale(undefined, 'en')).toBe(Locale.FRENCH);
    expect(resolveLocale('de', 'en')).toBe(Locale.FRENCH);
  });

  it('fills the placeholders, and shows a missing key as itself', () => {
    expect(translate(Locale.FRENCH, 'signIn.submit')).toBe('Se connecter');
    expect(translate(Locale.ARABIC, 'signIn.submit')).toBe('دخول');
    expect(translate(Locale.FRENCH, 'signIn.nowhere')).toBe('signIn.nowhere');
  });
});

describe('the layout’s direction', () => {
  it('reloads only when the direction changes', async () => {
    await expect(applyDirection(false, false)).resolves.toBe(false);
    expect(Updates.reloadAsync).not.toHaveBeenCalled();

    await expect(applyDirection(true, false)).resolves.toBe(true);
    expect(I18nManager.forceRTL).toHaveBeenCalledWith(true);
    expect(Updates.reloadAsync).toHaveBeenCalledTimes(1);
  });

  it('reloads through the dev menu in development, where expo-updates cannot', async () => {
    await applyDirection(true, true);
    expect(DevSettings.reload).toHaveBeenCalledTimes(1);
    expect(Updates.reloadAsync).not.toHaveBeenCalled();
  });

  it('goes on when the reload is refused — the direction applies at the next start', async () => {
    (Updates.reloadAsync as jest.Mock).mockRejectedValueOnce(new Error('ERR_UPDATES_DISABLED'));
    await expect(applyDirection(true, false)).resolves.toBe(false);
    expect(I18nManager.forceRTL).toHaveBeenCalledWith(true);
  });
});

function Probe() {
  const { locale, ready, t } = useI18n();
  return <Text testID="probe">{`${locale}|${ready}|${t('signIn.submit')}`}</Text>;
}

describe('the language provider', () => {
  it('is ready at once when the direction already fits, and speaks the account’s language', async () => {
    rtl = true;
    await render(
      <I18nProvider accountLocale="ar" known>
        <Probe />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('probe').props.children).toBe('ar|true|دخول'));
  });

  it('stays not ready while the app reloads to turn the layout around — the splash screen stays up', async () => {
    (Updates.reloadAsync as jest.Mock).mockImplementation(() => new Promise(() => undefined));
    await render(
      <I18nProvider accountLocale="ar" known>
        <Probe />
      </I18nProvider>,
    );
    await waitFor(() => expect(I18nManager.forceRTL).toHaveBeenCalledWith(true));
    expect(screen.getByTestId('probe').props.children).toBe('ar|false|دخول');
  });

  it('waits for the session before laying anything out', async () => {
    await render(
      <I18nProvider accountLocale={null} known={false}>
        <Probe />
      </I18nProvider>,
    );
    expect(screen.getByTestId('probe').props.children).toBe('fr|false|Se connecter');
    expect(I18nManager.forceRTL).not.toHaveBeenCalled();
  });
});
