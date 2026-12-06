import { describe, expect, it, vi } from 'vitest';
import { normalizeStoredImages, type StoredImages } from './normalize-stored-images';

/** The smallest JPEG that holds, and the same with a comment and data after its end. */
const CLEAN = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9]);
const DIRTY = Buffer.concat([CLEAN.subarray(0, 2), Buffer.from([0xff, 0xfe, 0x00, 0x04, 0x41, 0x42]), CLEAN.subarray(2), Buffer.from('tail')]);
const decodes = vi.fn(async () => true);
const BROKEN = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]);

/** 250 photos over three pages: dirty ones, clean ones, one with a wrong size, a broken one, a missing one. */
function store() {
  const rows = Array.from({ length: 250 }, (_, index) => ({
    id: `id-${String(index).padStart(3, '0')}`,
    storageKey: `key-${index}`,
    contentType: 'image/jpeg',
    size: index % 2 === 0 ? DIRTY.length : CLEAN.length,
  }));
  rows[1]!.size = 99;
  const blobs = new Map<string, Buffer>(rows.map((row, index) => [row.storageKey, index % 2 === 0 ? DIRTY : CLEAN]));
  blobs.set('key-3', BROKEN);
  blobs.delete('key-5');
  const images: StoredImages = {
    page: async (after, take) => rows.filter((row) => after === null || row.id > after).slice(0, take),
    setSize: vi.fn(async (id: string, size: number) => {
      rows.find((row) => row.id === id)!.size = size;
    }),
  };
  const store = {
    get: vi.fn(async (key: string) => blobs.get(key) ?? null),
    put: vi.fn(async (key: string, bytes: Buffer) => void blobs.set(key, bytes)),
  };
  return { rows, blobs, images, store };
}

describe('the photos stored before', () => {
  it('a dry run counts, and writes nothing', async () => {
    const { images, store: blobs } = store();
    const tally = await normalizeStoredImages(images, blobs, false, decodes);
    expect(tally).toEqual({ images: 250, cleaned: 125, resized: 1, unreadable: 1, undecodable: 0, missing: 1 });
    expect(blobs.put).not.toHaveBeenCalled();
    expect(images.setSize).not.toHaveBeenCalled();
  });

  it('applied, cleans every photo, sets every size right, leaves a broken one as it is — and a second run finds nothing', async () => {
    const { rows, blobs, images, store: blobStore } = store();
    await normalizeStoredImages(images, blobStore, true, decodes);

    expect(blobStore.put).toHaveBeenCalledTimes(125);
    expect([...blobs.entries()].filter(([key, bytes]) => key !== 'key-3' && !bytes.equals(CLEAN))).toEqual([]);
    expect(blobs.get('key-3')).toEqual(BROKEN);
    expect(rows.filter((row) => row.storageKey !== 'key-3' && row.size !== CLEAN.length)).toEqual([]);

    blobStore.put.mockClear();
    expect(await normalizeStoredImages(images, blobStore, true, decodes)).toEqual({ images: 250, cleaned: 0, resized: 0, unreadable: 1, undecodable: 0, missing: 1 });
    expect(blobStore.put).not.toHaveBeenCalled();
  });

  it('a run stopped between the bytes and the size is set right by the next', async () => {
    const { rows, images, store: blobStore } = store();
    vi.mocked(images.setSize).mockRejectedValueOnce(new Error('cut'));
    await expect(normalizeStoredImages(images, blobStore, true, decodes)).rejects.toThrow('cut');
    expect(rows[0]!.size).toBe(DIRTY.length);

    const tally = await normalizeStoredImages(images, blobStore, true, decodes);
    expect(tally.resized).toBeGreaterThanOrEqual(1);
    expect(rows[0]!.size).toBe(CLEAN.length);
  });

  it('leaves a photo whose cleaned bytes would not decode as it is, and counts it', async () => {
    const { blobs, images, store: blobStore } = store();
    const refusing = vi.fn(async (bytes: Buffer) => !bytes.equals(CLEAN));
    const tally = await normalizeStoredImages(images, blobStore, true, refusing);
    expect(tally).toMatchObject({ cleaned: 0, undecodable: 125 });
    expect(blobStore.put).not.toHaveBeenCalled();
    expect(blobs.get('key-0')).toEqual(DIRTY);
    expect(refusing).toHaveBeenCalledWith(CLEAN, 'image/jpeg');
  });

  it('stops on an error that is not a broken photo', async () => {
    const { images, store: blobStore } = store();
    blobStore.get.mockRejectedValueOnce(new Error('store down'));
    await expect(normalizeStoredImages(images, blobStore, false, decodes)).rejects.toThrow('store down');
  });
});
