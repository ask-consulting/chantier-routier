// Navigation and the camera are replaced in every test: see src/test/mocks.ts.
jest.mock('expo-router', () => {
  const { router, searchParams, useIsFocused, usePreventRemove } = require('./src/test/mocks');
  return { router, useIsFocused, usePreventRemove, Link: 'Link', Redirect: () => null, useLocalSearchParams: () => searchParams };
});

jest.mock('./src/shared/lib/use-photo-picker', () => {
  const { picked } = require('./src/test/mocks');
  return {
    usePhotoPicker: () => ({
      takePhoto: async () => picked.photos,
    }),
  };
});

// The image manipulator is native: a test sees what it is asked, and a copy's address.
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: (...args) => require('./src/test/mocks').manipulator.manipulateAsync(...args),
  SaveFormat: { JPEG: 'jpeg', PNG: 'png', WEBP: 'webp' },
}));

// The phone's files, in memory: see src/test/file-system.ts.
jest.mock('expo-file-system', () => require('./src/test/file-system'));

// Lucide ships only ES modules (`.mjs`), which Jest's CommonJS runtime cannot
// load. Icons carry no behaviour worth testing: each becomes an empty component.
jest.mock('lucide-react-native', () =>
  new Proxy({ __esModule: true }, { get: (target, name) => (name in target ? target[name] : () => null) }),
);

// The system insets, without a native SafeAreaProvider: the library's own mock.
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

// The API of the tests: any https address — no request leaves the test.
process.env.EXPO_PUBLIC_API_URL = 'https://api.test';
// Jest runs with __DEV__ true: a shell's EXPO_PUBLIC_ALL_READY=1 would open every closed flag in the tests (#656).
delete process.env.EXPO_PUBLIC_ALL_READY;

// The phone's plain storage, in memory: the library's own mock.
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

// The network, online unless a test says otherwise: see src/test/network.ts.
jest.mock('@react-native-community/netinfo', () => require('./src/test/network').netInfo);

// The tests start at noon in Tunis, on the day they are run, and the clock goes
// on from there: a file loaded before midnight and run after it read two days.
// The day itself stays the real one, so that a date written in a test still goes
// stale in sight. Around midnight: `src/features/after-midnight.spec.tsx`.
{
  const RealDate = Date;
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Tunis' }).format(new RealDate());
  const ahead = RealDate.parse(`${day}T12:00:00+01:00`) - RealDate.now();
  global.Date = class Date extends RealDate {
    constructor(...args) {
      super(...(args.length === 0 ? [RealDate.now() + ahead] : args));
    }
    static now() {
      return RealDate.now() + ahead;
    }
  };
}
