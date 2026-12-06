import type { BlobStore } from '../domain/file.ports';
import { normalizeImage, UnreadableImageError } from '../domain/image-metadata';

/** The photos already stored, read by pages across every company: maintenance, not a request. */
export interface StoredImages {
  page(after: string | null, take: number): Promise<{ id: string; storageKey: string; contentType: string; size: number }[]>;
  setSize(id: string, size: number): Promise<void>;
}

/** What a run did, counted — no id, no key, no company. */
export interface Tally {
  images: number;
  /** Rewritten without what the camera wrote around them (with `apply`), or that would be. */
  cleaned: number;
  /** Already clean, but whose recorded size was wrong: set right. */
  resized: number;
  /** Their structure does not hold: left as they are, to look at by hand. */
  unreadable: number;
  /** Cleaned, but the result would not decode: left as they are, to look at by hand. */
  undecodable: number;
  /** A row whose bytes are not in the store. */
  missing: number;
}

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const PAGE = 100;

/**
 * Cleans the photos sent before uploads were normalized, as `UploadFileHandler`
 * does now. A dry run by default: `apply` writes.
 *
 * Idempotent: a photo cleaned once comes back unchanged, so a second run finds
 * nothing to write — and a run cut half-way is simply run again. The size is
 * written after the bytes; a run stopped between the two is set right by the
 * next (`resized`).
 */
export async function normalizeStoredImages(
  images: StoredImages,
  blobs: Pick<BlobStore, 'get' | 'put'>,
  apply: boolean,
  /** Whether bytes still decode as an image of that type: checked before anything is written. */
  decodes: (bytes: Buffer, contentType: string) => Promise<boolean>,
): Promise<Tally> {
  const tally: Tally = { images: 0, cleaned: 0, resized: 0, unreadable: 0, undecodable: 0, missing: 0 };
  let after: string | null = null;
  for (;;) {
    const page = await images.page(after, PAGE);
    if (page.length === 0) {
      return tally;
    }
    for (const image of page) {
      tally.images++;
      const bytes = await blobs.get(image.storageKey);
      if (!bytes) {
        tally.missing++;
        continue;
      }
      let normalized: Uint8Array;
      try {
        normalized = normalizeImage(bytes, image.contentType);
      } catch (error) {
        if (error instanceof UnreadableImageError) {
          tally.unreadable++;
          continue;
        }
        throw error;
      }
      const changed = !Buffer.from(normalized).equals(bytes);
      if (changed && !(await decodes(Buffer.from(normalized), image.contentType))) {
        tally.undecodable++;
        continue;
      }
      if (changed) {
        tally.cleaned++;
      } else if (normalized.length !== image.size) {
        tally.resized++;
      }
      if (apply && changed) {
        await blobs.put(image.storageKey, Buffer.from(normalized), image.contentType);
      }
      if (apply && normalized.length !== image.size) {
        await images.setSize(image.id, normalized.length);
      }
    }
    after = page[page.length - 1]!.id;
  }
}
