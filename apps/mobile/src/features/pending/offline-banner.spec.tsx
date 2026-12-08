import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resumeWrites, setPendingWrites, stopWrites } from '@/shared/offline/outbox';
import { setPendingRows, type PendingRow } from '@/shared/offline/pending-rows';
import { resetMocks, router } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { OfflineBanner, SETTLE_MS } from './offline-banner';

const row = (key: string, state: PendingRow['state']): PendingRow => ({
  source: 'quantities',
  key,
  state,
  queuedAt: 1,
  worksiteId: 'rn7',
  what: 'pending.what.quantity',
  detail: { key: 'pending.detail.done', values: { task: 'Enrobés' } },
});

async function open(locale: string | null = null) {
  await render(
    <I18nProvider accountLocale={locale} known>
      <OfflineBanner />
    </I18nProvider>,
  );
}
const settle = async () => act(async () => jest.advanceTimersByTime(SETTLE_MS));

let announce: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  resetMocks();
  goOnline();
  setPendingWrites('quantities', 0);
  setPendingRows('quantities', []);
  resumeWrites();
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  announce.mockRestore();
});

describe('the banner above every screen (docs/23)', () => {
  it('says nothing online with nothing to take up again — waiting writes included, they leave', async () => {
    setPendingWrites('quantities', 2);
    await open();
    await settle();
    expect(screen.queryByText(/Hors réseau|à reprendre/)).toBeNull();
  });

  it('says « Hors réseau » only once the network has stayed down for 2 s — a flicker is not news', async () => {
    await open();
    await act(async () => goOffline());
    await act(async () => jest.advanceTimersByTime(SETTLE_MS - 100));
    expect(screen.queryByText('Hors réseau')).toBeNull();
    await act(async () => goOnline());
    await settle();
    expect(screen.queryByText('Hors réseau')).toBeNull();
    expect(announce).not.toHaveBeenCalled();

    await act(async () => goOffline());
    await settle();
    expect(screen.getByText('Hors réseau')).toBeTruthy();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('Hors réseau');
    // Nothing waiting: nothing to open.
    expect(screen.queryByText('Voir')).toBeNull();

    await act(async () => goOnline());
    await settle();
    expect(screen.queryByText('Hors réseau')).toBeNull();
    expect(announce).toHaveBeenLastCalledWith('Réseau revenu');
  });

  it('says how many writes wait offline, one or several, and opens « Envois en attente »', async () => {
    setPendingWrites('quantities', 1);
    await open();
    await act(async () => goOffline());
    await settle();
    expect(screen.getByText('Hors réseau · 1 envoi en attente')).toBeTruthy();
    await act(async () => setPendingWrites('quantities', 3));
    expect(screen.getByText('Hors réseau · 3 envois en attente')).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: 'Hors réseau · 3 envois en attente, Voir' }));
    expect(router.push).toHaveBeenCalledWith('/pending');
  });

  it('says the writes to take up again online — refused or held for a lost photo — never counted as waiting', async () => {
    setPendingWrites('quantities', 1);
    setPendingRows('quantities', [row('a', { kind: 'waiting' }), row('b', { kind: 'refused', reason: 'x' }), row('c', { kind: 'photoLost' })]);
    await open();
    await settle();
    expect(screen.getByText('2 envois à reprendre')).toBeTruthy();
    await act(async () => goOffline());
    await settle();
    expect(screen.getByText('Hors réseau · 1 envoi en attente · 2 envois à reprendre')).toBeTruthy();
  });

  it('forgets the rows of an account left', async () => {
    setPendingRows('quantities', [row('b', { kind: 'refused', reason: 'x' })]);
    await open();
    expect(screen.getByText('1 envoi à reprendre')).toBeTruthy();
    await act(async () => stopWrites());
    expect(screen.queryByText(/à reprendre/)).toBeNull();
  });

  it('sits below the status bar, never over it', async () => {
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 47, bottom: 34, left: 0, right: 0 });
    await open();
    await act(async () => goOffline());
    await settle();
    expect(screen.getByTestId('offline-banner').props.style).toMatchObject({ paddingTop: 47 });
    jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 0, bottom: 0, left: 0, right: 0 });
  });

  it('speaks tounsi, in its six forms', async () => {
    setPendingWrites('quantities', 2);
    await open('ar');
    await act(async () => goOffline());
    await settle();
    expect(screen.getByText('ما فماش شبكة · زوز إدخالات يستنّاو')).toBeTruthy();
    await act(async () => setPendingWrites('quantities', 5));
    expect(screen.getByText('ما فماش شبكة · 5 إدخالات يستنّاو')).toBeTruthy();
  });
});
