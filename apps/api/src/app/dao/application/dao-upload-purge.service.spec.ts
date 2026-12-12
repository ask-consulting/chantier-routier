import { describe, expect, it } from 'vitest';
import type { BlobStore } from '../../files/domain/file.ports';
import type { DaoImportQueue } from '../domain/dao-import.port';
import { DaoUploadPurge } from './dao-upload-purge.service';

function setUp(abandoned: DaoImportQueue['abandoned'], failing: string[] = []) {
  const deleted: string[] = [];
  const dropped: string[] = [];
  const queue = { abandoned, drop: async (id: string) => void dropped.push(id) } as unknown as DaoImportQueue;
  const blobs = {
    delete: async (key: string) => {
      if (failing.includes(key)) {
        throw new Error('store unavailable');
      }
      deleted.push(key);
    },
  } as unknown as BlobStore;
  return { purge: new DaoUploadPurge(queue, blobs), deleted, dropped };
}

describe('the purge of sendings left half-way (docs/29)', () => {
  it('takes their bytes first, and a row only once every byte of it went', async () => {
    const { purge, deleted, dropped } = setUp(
      async (after) => after ? [] : [
        { id: 'whole', storageKeys: ['o/whole/1', 'o/whole/2'] },
        { id: 'stuck', storageKeys: ['o/stuck/1', 'o/stuck/2'] },
      ],
      ['o/stuck/2'],
    );
    expect(await purge.run()).toBe(1);
    expect(deleted).toEqual(['o/whole/1', 'o/whole/2', 'o/stuck/1']);
    expect(dropped).toEqual(['whole']);
  });

  it('goes on to the last one, page after page — those that will not go never keep the others waiting', async () => {
    const all = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, storageKeys: [`o/${id}`] }));
    const asked: (string | undefined)[] = [];
    const { purge, dropped } = setUp(async (after) => (asked.push(after), all.filter(({ id }) => !after || id > after).slice(0, 2)), ['o/a', 'o/b']);
    expect(await purge.run()).toBe(3);
    expect(dropped).toEqual(['c', 'd', 'e']);
    expect(asked).toEqual([undefined, 'b', 'd', 'e']);
  });

  it('never throws, at start-up or at night: the next run takes up what is left', async () => {
    const { purge, dropped } = setUp(async () => Promise.reject(new Error('database unavailable')));
    expect(await purge.run()).toBe(0);
    purge.onApplicationBootstrap();
    expect(dropped).toEqual([]);
  });
});
