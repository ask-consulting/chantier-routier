import { isPlural, Locale, missingKeys, PLURAL_FORMS, type Messages } from '@chantia/shared';
import { dt } from '@/test/money';
import { render, screen, waitFor } from '@testing-library/react-native';
import * as Updates from 'expo-updates';
import { DevSettings, I18nManager, Text } from 'react-native';
import { applyDirection } from './direction';
import { formatAmount, relativeTime } from '@/shared/lib/format';
import { MESSAGES, pluralForm, resolveLocale, translate } from './i18n';
import { I18nProvider, useI18n } from './i18n-provider';
import { ar } from './messages/ar';
import { fr } from './messages/fr';

jest.mock('expo-updates', () => ({ reloadAsync: jest.fn(async () => undefined) }));
const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  setItemAsync: jest.fn(async (key: string, value: string) => void mockStore.set(key, value)),
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  deleteItemAsync: jest.fn(async (key: string) => void mockStore.delete(key)),
}));
jest.mock('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));

let rtl = false;
beforeEach(() => {
  rtl = false;
  mockStore.clear();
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
  it('give every plural all the forms its language uses — six in Arabic, one and other in French', () => {
    const plurals = (messages: Messages, prefix = ''): [string, Record<string, string>][] =>
      Object.entries(messages).flatMap(([key, value]) =>
        typeof value === 'string' ? [] : isPlural(value) ? [[`${prefix}${key}`, value]] : plurals(value, `${prefix}${key}.`),
      );
    const arabic = plurals(ar);
    const french = plurals(fr);
    expect(arabic.length).toBeGreaterThan(0);
    for (const [key, forms] of arabic) {
      expect([key, Object.keys(forms).sort()]).toEqual([key, [...PLURAL_FORMS].sort()]);
    }
    for (const [key, forms] of french) {
      expect([key, Object.keys(forms).sort()]).toEqual([key, ['one', 'other']]);
    }
  });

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
    expect(translate(Locale.ARABIC, 'signIn.submit')).toBe('ادخل');
    expect(translate(Locale.FRENCH, 'signIn.nowhere')).toBe('signIn.nowhere');
  });
});

describe('the layout’s direction', () => {
  it('reloads only when the direction changes', async () => {
    await expect(applyDirection(false, false)).resolves.toBe('fits');
    expect(Updates.reloadAsync).not.toHaveBeenCalled();

    await expect(applyDirection(true, false)).resolves.toBe('reloading');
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
    await expect(applyDirection(true, false)).resolves.toBe('restartNeeded');
    expect(I18nManager.forceRTL).toHaveBeenCalledWith(true);
  });
});

function Probe() {
  const { locale, ready, t } = useI18n();
  return <Text testID="probe">{`${locale}|${ready}|${t('signIn.submit')}`}</Text>;
}

describe('no reload loop', () => {
  it('reloads once for a direction; if it did not take, starts all the same and says to restart', async () => {
    // First start in Arabic: one reload asked, the marker set before it.
    await expect(applyDirection(true, false)).resolves.toBe('reloading');
    expect(mockStore.get('chantia.direction.reloadedFor')).toBe('rtl');
    // The engine did not turn the layout: next start, no second reload.
    rtl = false;
    await expect(applyDirection(true, false)).resolves.toBe('restartNeeded');
    expect(Updates.reloadAsync).toHaveBeenCalledTimes(1);
    // A third start: still no reload.
    await expect(applyDirection(true, false)).resolves.toBe('restartNeeded');
    expect(Updates.reloadAsync).toHaveBeenCalledTimes(1);
  });

  it('forgets the marker once the direction fits, so that a later change of language gets its reload', async () => {
    await applyDirection(true, false);
    rtl = true;
    await expect(applyDirection(true, false)).resolves.toBe('fits');
    expect(mockStore.size).toBe(0);
    await expect(applyDirection(false, false)).resolves.toBe('reloading');
    expect(Updates.reloadAsync).toHaveBeenCalledTimes(2);
  });

  it('shows the notice when the direction did not take', async () => {
    mockStore.set('chantia.direction.reloadedFor', 'rtl');
    function Restart() {
      const { restartNeeded, ready, t } = useI18n();
      return <Text testID="restart">{`${ready}|${restartNeeded ? t('app.restartForLanguage') : ''}`}</Text>;
    }
    await render(
      <I18nProvider accountLocale="ar" known>
        <Restart />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('restart').props.children).toBe('true|سكّر التطبيقة وعاود حلّها باش تتبدّل اللغة.'));
  });
});

describe('plurals and formats', () => {
  it('chooses the plural form by CLDR’s rules — six in Arabic, two in French', () => {
    const forms = (locale: Locale) => [0, 1, 2, 3, 10, 11, 99, 100, 102, 111].map((n) => pluralForm(locale, n));
    expect(forms(Locale.ARABIC)).toEqual(['zero', 'one', 'two', 'few', 'few', 'many', 'many', 'other', 'other', 'many']);
    expect(forms(Locale.FRENCH)).toEqual(['one', 'one', 'other', 'other', 'other', 'other', 'other', 'other', 'other', 'other']);
  });

  it('takes a plural message’s form from count, `other` failing that', () => {
    const fr = MESSAGES[Locale.FRENCH] as Record<string, unknown>;
    const ar = MESSAGES[Locale.ARABIC] as Record<string, unknown>;
    fr.test = { days: { one: '{count} jour', other: '{count} jours' } };
    ar.test = { days: { zero: 'لا يوم', one: 'يوم واحد', two: 'يومان', few: '{count} أيام', other: '{count} يوم' } };
    try {
      expect([0, 1, 2, 5].map((count) => translate(Locale.FRENCH, 'test.days', { count }))).toEqual(['0 jour', '1 jour', '2 jours', '5 jours']);
      expect([0, 2, 5, 11].map((count) => translate(Locale.ARABIC, 'test.days', { count }))).toEqual(['لا يوم', 'يومان', '5 أيام', '11 يوم']);
    } finally {
      delete fr.test;
      delete ar.test;
    }
  });

  it('says the unread notifications with the right plural, in both languages', () => {
    expect(translate(Locale.FRENCH, 'tabs.notifications', { count: 1 })).toBe('Notifications, 1 nouvelle');
    expect(translate(Locale.FRENCH, 'tabs.notifications', { count: 3 })).toBe('Notifications, 3 nouvelles');
    expect(translate(Locale.ARABIC, 'tabs.notifications', { count: 2 })).toBe('الإشعارات، زوز إشعارات جدد');
    expect(translate(Locale.ARABIC, 'tabs.notifications', { count: 5 })).toBe('الإشعارات، 5 إشعارات جدد');
    expect(translate(Locale.ARABIC, 'tabs.notifications', { count: 11 })).toBe('الإشعارات، 11 إشعار جديد');
    expect(translate(Locale.ARABIC, 'tabs.notifications', { count: 100 })).toBe('الإشعارات، 100 إشعار جديد');
  });

  it('formats amounts and times in the language — Latin digits in both', () => {
    expect(formatAmount(1_230_000, 'ar')).toBe(dt('1 230,000 د.ت'));
    expect(formatAmount(1_230_000, 'fr')).toBe(dt('1 230,000 DT'));
    expect(relativeTime(30, 'ar')).toBe('منذ 30\u00a0د');
    expect(relativeTime(24 * 60, 'ar')).toBe('أمس');
  });
});

describe('the language provider', () => {
  it('is ready at once when the direction already fits, and speaks the account’s language', async () => {
    rtl = true;
    await render(
      <I18nProvider accountLocale="ar" known>
        <Probe />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('probe').props.children).toBe('ar|true|ادخل'));
  });

  it('stays not ready while the app reloads to turn the layout around — the splash screen stays up', async () => {
    (Updates.reloadAsync as jest.Mock).mockImplementation(() => new Promise(() => undefined));
    await render(
      <I18nProvider accountLocale="ar" known>
        <Probe />
      </I18nProvider>,
    );
    await waitFor(() => expect(I18nManager.forceRTL).toHaveBeenCalledWith(true));
    expect(screen.getByTestId('probe').props.children).toBe('ar|false|ادخل');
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
