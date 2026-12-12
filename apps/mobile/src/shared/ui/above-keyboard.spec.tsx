import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Keyboard, Platform, StyleSheet, View } from 'react-native';
import { AppText, Screen } from './kit';
import { TILE_GAP, tabBarHeight, tileWidth } from './text-room';

type Shown = { endCoordinates: { screenY: number } };
type Measured = (x: number, y: number, width: number, height: number) => void;
/** The jest mock every view shares: where the screen stands in the window. */
const measureInWindow = (View as unknown as { prototype: { measureInWindow: jest.Mock<void, [Measured]> } }).prototype.measureInWindow;

/** Who listens to the keyboard, by event. */
let heard: Map<string, (event: Shown) => void>;
let place: { y: number; height: number };
const platform = Platform.OS;

beforeEach(() => {
  heard = new Map();
  // Under a header of 100, down to the bottom of a phone 800 high.
  place = { y: 100, height: 700 };
  measureInWindow.mockImplementation((said) => said(0, place.y, 360, place.height));
  jest.spyOn(Keyboard, 'addListener').mockImplementation(((event: string, run: (shown: Shown) => void) => {
    heard.set(event, run);
    return { remove: () => void heard.delete(event) };
  }) as never);
});
afterEach(() => {
  Platform.OS = platform;
  measureInWindow.mockReset();
  jest.restoreAllMocks();
});

const form = () =>
  render(
    <Screen>
      <AppText>Enregistrer</AppText>
    </Screen>,
  );
const left = () => StyleSheet.flatten(screen.getByTestId('above-keyboard').props.style).paddingBottom;
const keyboard = (screenY: number | null) =>
  act(async () => (screenY === null ? heard.get('keyboardDidHide')?.({ endCoordinates: { screenY: 800 } }) : heard.get('keyboardDidShow')?.({ endCoordinates: { screenY } })));

describe('a form and the keyboard', () => {
  it('Android: the screen stops where the keyboard starts, and takes its place back when it closes', async () => {
    Platform.OS = 'android';
    const view = await form();
    expect(left()).toBe(0);
    await keyboard(500);
    expect(left()).toBe(300);
    // Taller, with its suggestions.
    await keyboard(450);
    expect(left()).toBe(350);
    await keyboard(null);
    expect(left()).toBe(0);
    await view.unmount();
    expect([...heard.keys()]).toEqual([]);
  });

  it('Android: a banner come above the screen meanwhile is counted, and a window that shrank by itself leaves nothing to add', async () => {
    Platform.OS = 'android';
    const view = await form();
    await keyboard(500);
    place = { y: 140, height: 640 };
    await fireEvent(screen.getByTestId('above-keyboard'), 'layout', {});
    expect(left()).toBe(280);
    place = { y: 100, height: 400 };
    await fireEvent(screen.getByTestId('above-keyboard'), 'layout', {});
    expect(left()).toBe(0);
    await view.unmount();
  });

  it('closed before the screen was measured: nothing is left empty at the bottom', async () => {
    Platform.OS = 'android';
    const view = await form();
    let answer: Measured = () => undefined;
    measureInWindow.mockImplementation((said) => void (answer = said));
    await keyboard(500);
    await keyboard(null);
    await act(async () => answer(0, 100, 360, 700));
    expect(left()).toBe(0);
    await view.unmount();
  });

  it('iPhone: the scroll view leaves the room itself, so the screen adds none', async () => {
    Platform.OS = 'ios';
    const view = await form();
    expect([...heard.keys()]).toEqual([]);
    expect(left()).toBe(0);
    await view.unmount();
  });

  it('a button answers at the first press while the keyboard is open', async () => {
    const view = await form();
    const scroll = screen.getByTestId('above-keyboard').children[0] as { props: object };
    expect(scroll.props).toMatchObject({ keyboardShouldPersistTaps: 'handled', automaticallyAdjustKeyboardInsets: true });
    await view.unmount();
  });
});

it('the tab bar grows with its labels and the system’s bar, and never shrinks under a smaller text', () => {
  expect([tabBarHeight(1, 0), tabBarHeight(2, 48), tabBarHeight(0.85, 0)]).toEqual([64, 126, 64]);
});

describe('how many tiles stand side by side', () => {
  it.each([
    // Width, text size, tiles.
    [320, 1, 3],
    [360, 1, 3],
    [412, 1.3, 3],
    [360, 1.3, 2],
    [320, 1.3, 2],
    [412, 2, 2],
    [320, 2, 1],
    [320, 3, 1],
  ])('a phone %s wide, text at %s: %s', (width, fontScale, tiles) => {
    const room = width - 58;
    const each = tileWidth(width, fontScale, 58);
    expect(tiles * each + (tiles - 1) * TILE_GAP).toBeLessThanOrEqual(room);
    expect((tiles + 1) * each + tiles * TILE_GAP).toBeGreaterThan(room);
  });
});
