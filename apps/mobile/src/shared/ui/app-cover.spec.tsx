import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Platform, StyleSheet, TextInput, type AppStateStatus } from 'react-native';
import RootLayout from '@/app/_layout';
import appJson from '../../../app.json';
import { AppCover } from './app-cover';

// The config plugin is plain Node, run by Expo at build time.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { coverRecents } = require('../../../plugins/with-recents-cover') as { coverRecents(source: string): string };

// The root's own frame, without its screens: what matters here is what stands over them.
jest.mock('expo-router', () => {
  const Stack = Object.assign(() => null, { Screen: () => null, Protected: () => null });
  return { Stack, DarkTheme: { colors: {} }, DefaultTheme: { colors: {} }, ThemeProvider: ({ children }: { children: React.ReactNode }) => children, router: {} };
});

const listeners = new Set<() => void>();
const before = Object.getOwnPropertyDescriptor(AppState, 'currentState')!;
let now: AppStateStatus;
let platform: { restore(): void };
let spied: jest.SpyInstance;
const on = (os: typeof Platform.OS) => {
  platform.restore();
  platform = jest.replaceProperty(Platform, 'OS', os);
};
/** As the phone tells the app. */
const appIs = (state: AppStateStatus) =>
  act(async () => {
    now = state;
    listeners.forEach((listener) => listener());
  });
beforeEach(() => {
  now = 'active';
  platform = jest.replaceProperty(Platform, 'OS', 'ios');
  Object.defineProperty(AppState, 'currentState', { configurable: true, get: () => now });
  spied = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.add(listener as () => void);
    return { remove: () => listeners.delete(listener as () => void) } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => {
  platform.restore();
  spied.mockRestore();
  Object.defineProperty(AppState, 'currentState', before);
  expect(listeners.size).toBe(0);
});
const cover = () => screen.queryByTestId('app-cover', { includeHiddenElements: true });

describe('the app in the list of recent apps', () => {
  it('iOS: covered whole from « inactive », before the system takes its picture; gone once back', async () => {
    const view = await render(<AppCover color="#123456" />);
    expect(cover()).toBeNull();
    await appIs('inactive');
    expect(StyleSheet.flatten(cover()!.props.style)).toMatchObject({ ...StyleSheet.flatten(StyleSheet.absoluteFill), backgroundColor: '#123456' });
    await appIs('background');
    expect(cover()).toBeTruthy();
    await appIs('active');
    expect(cover()).toBeNull();
    await view.unmount();
  });

  it('over the window, not in the screen: the « + » sheet and the windows opened over it are covered too', async () => {
    const view = await render(<AppCover color="#123456" />);
    await appIs('inactive');
    expect(cover()!.parent!.type).toBe('RNSFullWindowOverlay');
    await view.unmount();
  });

  it('a short « inactive » — a permission asked, the control centre — and back: gone too, nothing typed lost', async () => {
    const view = await render(
      <>
        <TextInput accessibilityLabel="note" />
        <AppCover color="#123456" />
      </>,
    );
    const field = screen.getByLabelText('note');
    await fireEvent(field, 'focus');
    await appIs('inactive');
    await appIs('active');
    expect(cover()).toBeNull();
    // The very same field: nothing was mounted again.
    expect(screen.getByLabelText('note')).toBe(field);
    await view.unmount();
  });

  it('the phone back while an event was missed: the state is read, not counted', async () => {
    now = 'background';
    const view = await render(<AppCover color="#123456" />);
    expect(cover()).toBeTruthy();
    now = 'active';
    await view.rerender(<AppCover color="#123457" />);
    expect(cover()).toBeNull();
    await view.unmount();
  });

  it('stands at the root of the app, signed in or not', async () => {
    const view = await render(<RootLayout />);
    expect(cover()).toBeNull();
    await appIs('inactive');
    expect(cover()).toBeTruthy();
    await appIs('active');
    expect(cover()).toBeNull();
    await view.unmount();
  });

  it('Android: nothing drawn — the system does it', async () => {
    on('android');
    const view = await render(<AppCover color="#123456" />);
    await appIs('background');
    expect(cover()).toBeNull();
    await view.unmount();
  });

  describe('Android, at build time', () => {
    const ACTIVITY = 'class MainActivity : ReactActivity() {\n  override fun onCreate(savedInstanceState: Bundle?) {\n    super.onCreate(null)\n  }\n}\n';
    it('the recent apps show no picture, from Android 13 only — screenshots stay possible', () => {
      const written = coverRecents(ACTIVITY);
      expect(written).toContain('    super.onCreate(null)\n    if (android.os.Build.VERSION.SDK_INT >= 33) {\n      setRecentsScreenshotEnabled(false)\n    }\n  }');
      expect(written).not.toContain('FLAG_SECURE');
      // Run again, written once.
      expect(coverRecents(written)).toBe(written);
      expect(appJson.expo.plugins).toContain('./plugins/with-recents-cover');
    });

    it('a template it does not know: the build stops', () => {
      expect(() => coverRecents('class MainActivity')).toThrow('with-recents-cover');
    });
  });
});
