import { act, renderHook, waitFor } from '@testing-library/react-native';
import MockAdapter from 'axios-mock-adapter';
import { apiClient, SessionChangedError } from '@/shared/api/http-client';
import { startSession } from '@/shared/api/session';
import { refusedOnPosition, validateAttendanceDay } from '../api';
import { positionOf, readPosition } from './read-position';
import { useRollCallPosition } from './use-roll-call-position';
import { ApiError } from '@chantia/shared';

jest.mock('./ready', () => ({ ROLL_CALL_POSITION_READY: true }));

const mockLocation = {
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3, High: 4 },
};
jest.mock('expo-location', () => mockLocation);

const NOW = Date.parse('2026-12-10T09:00:00.000Z');
const reading = (more: Partial<{ latitude: number; longitude: number; accuracy: number | null; mocked: boolean; timestamp: number }> = {}) => ({
  coords: { latitude: 36.80004999, longitude: 10.18005001, accuracy: 12.5, ...more },
  timestamp: more.timestamp ?? NOW,
  ...(more.mocked === undefined ? {} : { mocked: more.mocked }),
});
const given = (granted: boolean, canAskAgain = true) => ({ granted, canAskAgain, status: granted ? 'granted' : 'undetermined' });

beforeEach(() => {
  jest.clearAllMocks();
  mockLocation.getForegroundPermissionsAsync.mockResolvedValue(given(true));
  mockLocation.requestForegroundPermissionsAsync.mockResolvedValue(given(true));
  mockLocation.getCurrentPositionAsync.mockResolvedValue(reading());
});

describe('the position as sent', () => {
  it('on 4 decimals, with its time and its accuracy', () => {
    expect(positionOf(reading(), 'ios')).toEqual({ lat: 36.8, lng: 10.1801, accuracyM: 12.5, at: '2026-12-10T09:00:00.000Z' });
  });

  it('says « simulated » on Android only — iOS tells nothing', () => {
    expect(positionOf(reading({ mocked: true }), 'android')).toMatchObject({ mocked: true });
    expect(positionOf(reading(), 'android')).toMatchObject({ mocked: false });
    expect(positionOf(reading({ mocked: true }), 'ios')).not.toHaveProperty('mocked');
  });

  it.each([
    ['no accuracy', reading({ accuracy: null })],
    ['a latitude out of bounds', reading({ latitude: 91 })],
    ['a time that is none', reading({ timestamp: Number.NaN })],
  ])('none for %s', (_case, location) => {
    expect(positionOf(location, 'ios')).toBeNull();
  });

  it('sends an accuracy past 500 m: the server judges it', () => {
    expect(positionOf(reading({ accuracy: 900 }), 'ios')).toMatchObject({ accuracyM: 900 });
  });
});

describe('one reading', () => {
  it('with the permission given: Balanced, never asking', async () => {
    expect(await readPosition(false, 'ios')).toMatchObject({ lat: 36.8 });
    expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: mockLocation.Accuracy.Balanced });
    expect(mockLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('asks only when told to, and only when the system still may', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue(given(false));
    expect(await readPosition(false, 'ios')).toBeNull();
    expect(mockLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();

    expect(await readPosition(true, 'ios')).toMatchObject({ lat: 36.8 });
    expect(mockLocation.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);

    mockLocation.getForegroundPermissionsAsync.mockResolvedValue(given(false, false));
    mockLocation.requestForegroundPermissionsAsync.mockClear();
    expect(await readPosition(true, 'ios')).toBeNull();
    expect(mockLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('refused: none, and nothing read', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue(given(false));
    mockLocation.requestForegroundPermissionsAsync.mockResolvedValue(given(false, false));
    expect(await readPosition(true, 'ios')).toBeNull();
    expect(mockLocation.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('too slow: none, at the bound', async () => {
    mockLocation.getCurrentPositionAsync.mockReturnValue(new Promise(() => undefined));
    expect(await readPosition(false, 'ios', 20)).toBeNull();
  });

  it('whatever fails is none, never an error', async () => {
    mockLocation.getCurrentPositionAsync.mockRejectedValue(new Error('Location services are disabled'));
    expect(await readPosition(false, 'ios')).toBeNull();
    mockLocation.getForegroundPermissionsAsync.mockRejectedValue(new Error('no native module'));
    expect(await readPosition(true, 'ios')).toBeNull();
  });
});

describe('the validation with a position', () => {
  const URL = '/worksites/ws-1/attendance/2026-12-10/validate';
  const POSITION = { lat: 36.8, lng: 10.18, accuracyM: 12, at: '2026-12-10T09:00:00.000Z' };
  const DAY = { worksiteId: 'ws-1', date: '2026-12-10', validatedAt: '2026-12-10T09:00:01.000Z', validatedBy: 'u1', entries: [] };
  let api: MockAdapter;
  beforeEach(() => {
    api = new MockAdapter(apiClient);
  });
  afterEach(() => api.restore());
  const bodies = () => api.history.post.map((call) => (call.data === undefined ? undefined : JSON.parse(call.data)));

  it('the switch off: no body, as before', async () => {
    api.onPost(new RegExp(`${URL}$`)).reply(200, DAY);
    await validateAttendanceDay('ws-1', '2026-12-10');
    expect(bodies()).toEqual([undefined]);
  });

  it('sends the position, or null when none was read', async () => {
    api.onPost(new RegExp(`${URL}$`)).reply(200, DAY);
    await validateAttendanceDay('ws-1', '2026-12-10', POSITION);
    await validateAttendanceDay('ws-1', '2026-12-10', null);
    expect(bodies()).toEqual([{ position: POSITION }, { position: null }]);
  });

  it.each([
    ['the field position', [{ field: 'position', code: 'form.errors.invalid', message: 'x' }]],
    ['a field under position', [{ field: 'position.lat', code: 'form.errors.max', message: 'x' }]],
  ])('refused on %s: sent once more without it, and only once', async (_case, errors) => {
    api.onPost(new RegExp(`${URL}$`)).replyOnce(400, { message: 'Bad Request', errors }).onPost(new RegExp(`${URL}$`)).reply(200, DAY);
    expect(await validateAttendanceDay('ws-1', '2026-12-10', POSITION)).toEqual(DAY);
    expect(bodies()).toEqual([{ position: POSITION }, undefined]);
  });

  it.each([
    ['a 400 on another field too', 400, [{ field: 'position.lat', code: 'x', message: 'x' }, { field: 'date', code: 'y', message: 'y' }]],
    ['a 400 without fields', 400, undefined],
    ['a 409 on the position', 409, [{ field: 'position', code: 'position.x', message: 'x' }]],
    ['a field only named like it', 400, [{ field: 'positions', code: 'form.errors.invalid', message: 'x' }]],
    // The field's name only: a code is not the position's refusal.
    ['a position code on another field', 400, [{ field: 'body', code: 'position.stale', message: 'x' }]],
  ])('%s: the error, never sent again', async (_case, status, errors) => {
    api.onPost(new RegExp(`${URL}$`)).reply(status, { message: 'no', ...(errors ? { errors } : {}) });
    await expect(validateAttendanceDay('ws-1', '2026-12-10', POSITION)).rejects.toBeInstanceOf(ApiError);
    expect(bodies()).toHaveLength(1);
  });

  it('the session changed between the two: the second never leaves', async () => {
    await startSession({ accessToken: 'a-1', refreshToken: 'r-1', expiresIn: 300 });
    api.onPost(new RegExp(`${URL}$`)).reply(async () => {
      await startSession({ accessToken: 'a-2', refreshToken: 'r-2', expiresIn: 300 });
      return [400, { message: 'x', errors: [{ field: 'position', code: 'x', message: 'x' }] }];
    });
    await expect(validateAttendanceDay('ws-1', '2026-12-10', POSITION)).rejects.toBeInstanceOf(SessionChangedError);
    expect(bodies()).toEqual([{ position: POSITION }]);
  });

  it('the second refusal is said, not tried a third time', async () => {
    api.onPost(new RegExp(`${URL}$`)).replyOnce(400, { message: 'x', errors: [{ field: 'position', code: 'x', message: 'x' }] }).onPost(new RegExp(`${URL}$`)).reply(403, { message: 'no' });
    await expect(validateAttendanceDay('ws-1', '2026-12-10', POSITION)).rejects.toMatchObject({ status: 403 });
    expect(bodies()).toHaveLength(2);
  });

  it('reads only an ApiError as the position’s refusal', () => {
    expect(refusedOnPosition(new Error('position'))).toBe(false);
    expect(refusedOnPosition(new ApiError(400, 'x', []))).toBe(false);
  });
});

describe('the roll call’s position, read ahead', () => {
  it('for whoever validates: read on opening, without asking', async () => {
    const { result, unmount } = await renderHook(() => useRollCallPosition(true));
    await waitFor(() => expect(result.current.position).toMatchObject({ lat: 36.8 }));
    expect(mockLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    await unmount();
  });

  it('for whoever does not: nothing read, and none to send', async () => {
    const { result, unmount } = await renderHook(() => useRollCallPosition(false));
    await act(async () => undefined);
    expect(mockLocation.getForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(result.current.position).toBeNull();
    await unmount();
  });

  it('asks at « Valider » — the first time', async () => {
    mockLocation.getForegroundPermissionsAsync.mockResolvedValue(given(false));
    const { result, unmount } = await renderHook(() => useRollCallPosition(true));
    await act(async () => undefined);
    expect(result.current.position).toBeNull();
    expect(mockLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    await act(async () => result.current.prepare());
    await waitFor(() => expect(result.current.position).toMatchObject({ lat: 36.8 }));
    expect(mockLocation.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    await unmount();
  });

  it('a later reading that fails never erases the one read', async () => {
    const { result, unmount } = await renderHook(() => useRollCallPosition(true));
    await waitFor(() => expect(result.current.position).toMatchObject({ lat: 36.8 }));
    mockLocation.getCurrentPositionAsync.mockRejectedValue(new Error('Location services are disabled'));
    await act(async () => result.current.prepare());
    await waitFor(() => expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    expect(result.current.position).toMatchObject({ lat: 36.8 });
    await unmount();
  });

  describe('at the confirmation, only a position read less than 2 min ago', () => {
    afterEach(() => jest.restoreAllMocks());

    it.each([
      ['2 min after it was read: sent', 120_000, true],
      ['2 min and 1 ms after: none, and read again', 120_001, false],
    ])('%s', async (_case, after, sent) => {
      const { result, unmount } = await renderHook(() => useRollCallPosition(true));
      await waitFor(() => expect(result.current.position).toMatchObject({ lat: 36.8 }));
      expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
      jest.spyOn(Date, 'now').mockReturnValue(NOW + after);
      let given: unknown;
      await act(async () => {
        given = result.current.atConfirmation();
      });
      if (sent) {
        expect(given).toMatchObject({ lat: 36.8, at: '2026-12-10T09:00:00.000Z' });
        expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
      } else {
        expect(given).toBeNull();
        await waitFor(() => expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(2));
      }
      await unmount();
    });

    it('none read yet: none', async () => {
      mockLocation.getForegroundPermissionsAsync.mockResolvedValue(given(false));
      const { result, unmount } = await renderHook(() => useRollCallPosition(true));
      await act(async () => undefined);
      expect(result.current.atConfirmation()).toBeNull();
      await unmount();
    });
  });

  it('one reading at a time', async () => {
    let done: (value: unknown) => void = () => undefined;
    mockLocation.getCurrentPositionAsync.mockReturnValue(new Promise((resolve) => (done = resolve)));
    const { result, unmount } = await renderHook(() => useRollCallPosition(true));
    await act(async () => undefined);
    await act(async () => result.current.prepare());
    expect(mockLocation.getCurrentPositionAsync).toHaveBeenCalledTimes(1);
    await act(async () => done(reading()));
    expect(result.current.position).toMatchObject({ lat: 36.8 });
    await unmount();
  });
});
