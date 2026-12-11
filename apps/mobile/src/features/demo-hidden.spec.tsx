import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import ComposeSheet from '@/app/compose';
import Home from '@/app/(tabs)/index';
import MenuScreen from '@/app/(tabs)/menu';
import NotificationsRoute from '@/app/notifications';
import PostRoute from '@/app/posts/[id]';
import PublishRoute from '@/app/publish';
import { ACTIVITY_FEED_READY } from '@/features/activity/ready';
import { SessionProvider } from '@/features/session/session-provider';
import { I18nProvider } from '@/shared/i18n/i18n-provider';
import { resetMocks } from '@/test/mocks';

// A redirect says where it goes; the foreman's day is its own screen, tested apart.
jest.mock('expo-router', () => {
  const { router, searchParams } = jest.requireActual('@/test/mocks');
  const { Text: Said } = jest.requireActual('react-native');
  return { router, Link: 'Link', useLocalSearchParams: () => searchParams, Redirect: ({ href }: { href: string }) => <Said>{`→ ${href}`}</Said> };
});
jest.mock('@/features/my-day/my-day', () => {
  const { Text: Said } = jest.requireActual('react-native');
  return { MyDay: () => <Said>Ma journée</Said> };
});

beforeEach(resetMocks);

describe('the real activity feed open: nothing invented is shown (docs/26)', () => {
  it('is open in the code shipped', () => {
    expect(ACTIVITY_FEED_READY).toBe(true);
  });

  it('opens the home on the foreman’s day alone — no made-up post under it', async () => {
    const home = await render(<Home />);
    expect(screen.getByText('Ma journée')).toBeTruthy();
    expect(screen.queryByText(/fictives/)).toBeNull();
    expect(screen.queryByText('Quoi de neuf sur le chantier ?')).toBeNull();
    await home.unmount();
  });

  it('sends the demo’s routes home: a post, « Publier », the notifications', async () => {
    for (const Route of [PostRoute, PublishRoute, NotificationsRoute]) {
      const shown = await render(<Route />);
      expect(screen.getByText('→ /')).toBeTruthy();
      expect(screen.queryByText(/fictiv|Rien n.est envoyé/)).toBeNull();
      await shown.unmount();
    }
  });

  it('offers no « Photo du chantier » to publish to the demo feed — the actions with an API stay', async () => {
    // Its words are translated since develop (#681): read through the provider.
    const sheet = await render(
      <I18nProvider accountLocale="fr" known>
        <ComposeSheet />
      </I18nProvider>,
    );
    expect(screen.queryByText('Photo du chantier')).toBeNull();
    expect(screen.getByText('Pointer l’équipe')).toBeTruthy();
    expect(screen.getByText('Dépense')).toBeTruthy();
    await sheet.unmount();
  });

  it('lists no demo notifications in the menu — the sections to come stay', async () => {
    const menu = await render(
      <QueryClientProvider client={new QueryClient()}>
        <SessionProvider>
          <I18nProvider accountLocale="fr" known>
            <MenuScreen />
          </I18nProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Clients')).toBeTruthy();
    expect(screen.queryByText('Notifications')).toBeNull();
    await menu.unmount();
  });
});
