import { forget, keep, read } from './device-store';

/**
 * What a queue gave up on — past seven days, never sent — kept by key on the
 * phone until the person has read so: a count said once, never twice for the
 * same write, whichever way it went (read back old, or the whole queue gone
 * for age).
 */
export interface GivenUp {
  /** Adds these keys, and says how many are now given up and not yet read. */
  add(accountId: string, keys: readonly string[]): Promise<number>;
  /** The person has read that they were given up. */
  acknowledge(accountId: string): Promise<void>;
}

export function givenUpList(name: string, key: RegExp): GivenUp {
  const readKeys = async (accountId: string): Promise<string[]> => {
    const stored = await read<unknown>(accountId, name);
    return Array.isArray(stored?.value) ? stored.value.filter((one): one is string => typeof one === 'string' && key.test(one)) : [];
  };
  return {
    async add(accountId, keys) {
      const all = [...new Set([...(await readKeys(accountId)), ...keys])];
      if (keys.length > 0) {
        await keep(accountId, name, all);
      }
      return all.length;
    },
    acknowledge: (accountId) => forget(accountId, name),
  };
}
