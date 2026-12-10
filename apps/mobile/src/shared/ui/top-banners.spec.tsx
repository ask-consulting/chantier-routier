import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';
import { useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { OfflineBanner, SETTLE_MS } from '@/features/pending/offline-banner';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { GivenUpBanner } from '@/shared/offline/given-up-banner';
import { resumeWrites } from '@/shared/offline/outbox';
import { resetMocks } from '@/test/mocks';
import { goOffline, goOnline } from '@/test/network';
import { TopBanners } from './top-banners';

/** A banner given up on, read and gone with « Compris ». */
function Dropped() {
  const [read, setRead] = useState(false);
  return read ? null : <GivenUpBanner message="2 pointages abandonnés" understood="Compris" onAcknowledge={() => setRead(true)} />;
}

async function open(children: React.ReactNode, alsoShown = false) {
  await render(
    <I18nProvider accountLocale={null} known>
      <TopBanners alsoShown={alsoShown}>{children}</TopBanners>
    </I18nProvider>,
  );
}
const margin = () => screen.getByTestId('top-banners').props.style.paddingTop;

let announce: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  resetMocks();
  goOnline();
  resumeWrites();
  jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 47, bottom: 34, left: 0, right: 0 });
  announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.mocked(useSafeAreaInsets).mockReturnValue({ top: 0, bottom: 0, left: 0, right: 0 });
  jest.useRealTimers();
  announce.mockRestore();
});

describe('one top margin for the banners above every screen', () => {
  it('none shown: no margin — the screens start where they always did', async () => {
    await open(<OfflineBanner />);
    expect(screen.queryByTestId('offline-banner')).toBeNull();
    expect(margin()).toBe(0);
  });

  it('a banner given up on, alone: below the status bar, then gone with its margin once read', async () => {
    await open(<Dropped />);
    expect(screen.getByText('2 pointages abandonnés')).toBeTruthy();
    expect(margin()).toBe(47);
    await fireEvent.press(screen.getByText('Compris'));
    expect(screen.queryByText('2 pointages abandonnés')).toBeNull();
    expect(margin()).toBe(0);
  });

  it('offline and given up together: the margin taken once, not by each banner', async () => {
    await open(
      <>
        <OfflineBanner />
        <Dropped />
      </>,
    );
    await act(async () => goOffline());
    await act(async () => jest.advanceTimersByTime(SETTLE_MS));
    expect(screen.getByText('Hors réseau')).toBeTruthy();
    expect(margin()).toBe(47);
    expect(screen.getByTestId('offline-banner').props.style.paddingTop).toBeUndefined();
  });

  it('the network back and nothing else: the margin leaves with the banner', async () => {
    await open(<OfflineBanner />);
    await act(async () => goOffline());
    await act(async () => jest.advanceTimersByTime(SETTLE_MS));
    expect(margin()).toBe(47);
    await act(async () => goOnline());
    await act(async () => jest.advanceTimersByTime(SETTLE_MS));
    expect(screen.queryByTestId('offline-banner')).toBeNull();
    expect(margin()).toBe(0);
  });

  it('a notice that is not a banner of the account, the language to restart: below the status bar too', async () => {
    await open(null, true);
    expect(margin()).toBe(47);
  });
});
