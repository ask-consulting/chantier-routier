import { describe, expect, it } from 'vitest';
import type { BlobStore } from '../domain/file.ports';
import { smokeKeyOf, storageSmoke } from './storage-smoke';

const ORG = '11111111-1111-4111-8111-111111111111';

function aStore(change: Partial<BlobStore> = {}) {
  const kept = new Map<string, Buffer>();
  const store: BlobStore = {
    available: true,
    put: async (key, bytes) => void kept.set(key, bytes),
    get: async (key) => kept.get(key) ?? null,
    delete: async (key) => void kept.delete(key),
    signedUrl: async (key) => `https://bucket.test/${key}?signature=s`,
    ...change,
  };
  const readUrl = async (url: string) => kept.get(new URL(url).pathname.slice(1)) ?? null;
  return { store, kept, readUrl };
}

describe('the storage smoke run', () => {
  it('writes, reads, signs, deletes and finds the object gone, under org/<organization>/smoke/', async () => {
    const { store, kept, readUrl } = aStore();
    const keys: string[] = [];
    const put = store.put.bind(store);
    store.put = async (key, bytes, type) => {
      keys.push(key);
      await put(key, bytes, type);
    };
    expect(await storageSmoke(store, ORG, readUrl)).toEqual(['write', 'read', 'sign', 'delete', 'gone'].map((step) => ({ step, ok: true })));
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(new RegExp(`^org/${ORG}/smoke/[0-9a-f-]{36}\\.txt$`));
    expect(kept.size).toBe(0);
  });

  it('says the step that failed by a code, never its message, and deletes the object all the same', async () => {
    const { store, kept, readUrl } = aStore({
      signedUrl: async () => {
        throw Object.assign(new Error('https://bucket.test/org/secret-key'), { name: 'SignatureDoesNotMatch' });
      },
    });
    const results = await storageSmoke(store, ORG, readUrl);
    expect(results).toContainEqual({ step: 'sign', ok: false, code: 'SignatureDoesNotMatch' });
    expect(JSON.stringify(results)).not.toContain('secret-key');
    expect(results.slice(-2)).toEqual([{ step: 'delete', ok: true }, { step: 'gone', ok: true }]);
    expect(kept.size).toBe(0);
  });

  it('prints a code only when it looks like one: never a URL nor a terminal escape', async () => {
    for (const name of ['https://bucket.test/org/key', '\x1b[31mRed', 'a'.repeat(65)]) {
      const { store, readUrl } = aStore({
        put: async () => {
          throw Object.assign(new Error('x'), { name });
        },
      });
      expect((await storageSmoke(store, ORG, readUrl))[0]).toEqual({ step: 'write', ok: false, code: 'unknown' });
    }
  });

  it('says other bytes read back as a mismatch, and tries the delete after a failed write', async () => {
    const other = aStore({ get: async () => Buffer.from('other') });
    expect(await storageSmoke(other.store, ORG, async () => Buffer.from('other'))).toContainEqual({ step: 'read', ok: false, code: 'mismatch' });
    let deleted = 0;
    const failing = aStore({
      put: async () => {
        throw Object.assign(new Error('denied'), { name: 'AccessDenied' });
      },
      delete: async () => void deleted++,
    });
    expect(await storageSmoke(failing.store, ORG, failing.readUrl)).toEqual([
      { step: 'write', ok: false, code: 'AccessDenied' },
      { step: 'delete', ok: true },
      { step: 'gone', ok: true },
    ]);
    expect(deleted).toBe(1);
  });

  it('takes an organization id only: never a path the caller wrote', () => {
    expect(() => smokeKeyOf('../x')).toThrow();
    expect(() => smokeKeyOf(`${ORG}/..`)).toThrow();
    expect(smokeKeyOf(ORG, 'id')).toBe(`org/${ORG}/smoke/id.txt`);
  });
});
