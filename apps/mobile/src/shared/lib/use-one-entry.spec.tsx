import { act, renderHook } from '@testing-library/react-native';
import { useOneEntry } from './use-one-entry';

let mockKeys = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `key-${(mockKeys += 1)}` }));
beforeEach(() => {
  mockKeys = 0;
});

describe('one press, one entry', () => {
  it('a second press in the same instant runs nothing; the next one, once the first is over, has a key of its own', async () => {
    const { result } = await renderHook(() => useOneEntry());
    const keys: string[] = [];
    let end = () => {};
    const entry = (newKey: () => string) => {
      keys.push(newKey());
      return new Promise<void>((resolve) => (end = resolve));
    };
    await act(async () => {
      void result.current.once(entry);
      void result.current.once(entry);
    });
    expect(keys).toEqual(['key-1']);
    expect(result.current.busy).toBe(true);
    await act(async () => end());
    expect(result.current.busy).toBe(false);
    await act(async () => void result.current.once(entry));
    expect(keys).toEqual(['key-1', 'key-2']);
  });

  it('a press made once the entry is over but before the screen is drawn again runs nothing', async () => {
    const { result } = await renderHook(() => useOneEntry());
    const runs: string[] = [];
    const entry = async (newKey: () => string) => void runs.push(newKey());
    await act(async () => {
      await result.current.once(entry);
      await result.current.once(entry);
    });
    expect(runs).toEqual(['key-1']);
  });

  it('an entry that failed leaves the button usable', async () => {
    const { result } = await renderHook(() => useOneEntry());
    await act(async () => {
      await expect(result.current.once(() => Promise.reject(new Error('full')))).rejects.toThrow('full');
    });
    expect(result.current.busy).toBe(false);
    const entry = jest.fn(async () => {});
    await act(async () => result.current.once(entry));
    expect(entry).toHaveBeenCalledTimes(1);
  });
});
