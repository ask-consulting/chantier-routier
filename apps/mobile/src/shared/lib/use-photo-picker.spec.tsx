import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, Pressable, Text } from 'react-native';
import { I18nProvider } from '@/shared/i18n/i18n-provider';

let mockGranted = false;
const mockLaunch = jest.fn(async () => ({ canceled: false, assets: [{ uri: 'file:///cache/a.jpg', fileName: 'a.jpg', width: 4, height: 3 }] }));
jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: async () => ({ granted: mockGranted }),
  launchCameraAsync: () => mockLaunch(),
}));
// The real one: every other test has a stand-in (jest.setup.js).
const { usePhotoPicker } = jest.requireActual<typeof import('./use-photo-picker')>('./use-photo-picker');

const taken = jest.fn();
function Probe() {
  const { takePhoto } = usePhotoPicker();
  return (
    <Pressable onPress={() => void takePhoto().then(taken)}>
      <Text>go</Text>
    </Pressable>
  );
}
const press = async (locale: 'fr' | 'ar') => {
  const view = await render(
    <I18nProvider accountLocale={locale} known>
      <Probe />
    </I18nProvider>,
  );
  await fireEvent.press(await screen.findByText('go'));
  await waitFor(() => expect(taken).toHaveBeenCalledTimes(1));
  await view.unmount();
};

describe('the camera', () => {
  beforeEach(() => {
    mockGranted = false;
    taken.mockClear();
    mockLaunch.mockClear();
  });

  it.each([
    ['fr', 'Appareil photo refusé', /^Autorisez l’appareil photo/],
    ['ar', 'الكاميرا موش مسموحة', /^اسمح بالكاميرا/],
  ] as const)('refused: says so in %s, opens nothing, gives nothing', async (locale, title, text) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await press(locale);
    expect(alert).toHaveBeenCalledWith(title, expect.stringMatching(text));
    expect(mockLaunch).not.toHaveBeenCalled();
    expect(taken).toHaveBeenCalledWith([]);
    alert.mockRestore();
  });

  it('allowed: gives the photo taken', async () => {
    mockGranted = true;
    await press('fr');
    expect(taken).toHaveBeenCalledWith([{ uri: 'file:///cache/a.jpg', name: 'a.jpg', width: 4, height: 3 }]);
  });
});
