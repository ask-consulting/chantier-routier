import { randomBytes, randomUUID } from 'node:crypto';
import type { BlobStore } from '../domain/file.ports';

export type SmokeStep = 'write' | 'read' | 'sign' | 'delete' | 'gone';
export interface SmokeResult {
  step: SmokeStep;
  ok: boolean;
  /** A code when not ok — an error's name, never its message: a message may name a key, a bucket or a URL. */
  code?: string;
}

/** Reads a signed URL's bytes, or null when it answers otherwise than 200. */
export type ReadUrl = (url: string) => Promise<Buffer | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONTENT_TYPE = 'text/plain';

/** An organization's id as the database writes it: lowercase. */
export function isOrganizationId(value: string): boolean {
  return UUID.test(value);
}

export function smokeKeyOf(organizationId: string, id: string = randomUUID()): string {
  if (!isOrganizationId(organizationId)) {
    throw new Error('Not an organization id');
  }
  return `org/${organizationId}/smoke/${id}.txt`;
}

/** A code is printed only if it looks like one: never a URL, a key nor a terminal escape. */
const CODE = /^[A-Za-z0-9_.-]{1,64}$/;

function codeOf(error: unknown): string {
  const code = typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : error instanceof Error ? error.name : 'unknown';
  return CODE.test(code) ? code : 'unknown';
}

/**
 * Writes an object of random bytes under `org/<organization>/smoke/`, reads
 * it back, reads it through a signed URL, deletes it, then checks it is gone.
 * Each step says OK or a code; the object is deleted whatever came before.
 */
export async function storageSmoke(blobs: BlobStore, organizationId: string, readUrl: ReadUrl, ttlSeconds = 60): Promise<SmokeResult[]> {
  const key = smokeKeyOf(organizationId);
  const bytes = Buffer.from(randomBytes(32).toString('hex'));
  const results: SmokeResult[] = [];
  const step = async (name: SmokeStep, run: () => Promise<boolean>): Promise<boolean> => {
    try {
      const ok = await run();
      results.push(ok ? { step: name, ok } : { step: name, ok, code: 'mismatch' });
      return ok;
    } catch (error) {
      results.push({ step: name, ok: false, code: codeOf(error) });
      return false;
    }
  };
  const written = await step('write', async () => {
    await blobs.put(key, bytes, CONTENT_TYPE);
    return true;
  });
  if (written) {
    await step('read', async () => (await blobs.get(key))?.equals(bytes) ?? false);
    await step('sign', async () => (await readUrl(await blobs.signedUrl(key, ttlSeconds, CONTENT_TYPE)))?.equals(bytes) ?? false);
  }
  // Even after a failed write: a write may land and still answer an error.
  const deleted = await step('delete', async () => {
    await blobs.delete(key);
    return true;
  });
  if (deleted) {
    await step('gone', async () => (await blobs.get(key)) === null);
  }
  return results;
}
