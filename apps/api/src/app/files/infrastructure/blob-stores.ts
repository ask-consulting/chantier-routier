import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StorageConfig } from '@config/storage.config';
import { BlobStore, dispositionFor } from '../domain/file.ports';
import { STORED_EXTENSIONS } from '../domain/storage-key';

/** organization / worksite / file: three ids, nothing the sender chose — the form before `org/…`, kept by files sent then. */
const KEY = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/;
/** A worksite's file: `org/<organization>/worksites/<worksite>/<file>.<ext>`, the extension read from its bytes. */
// A HEIC photo is refused when it is sent: never a worksite's file.
const WORKSITE_KEY = new RegExp(`^org/[0-9a-f-]{36}/worksites/[0-9a-f-]{36}/[0-9a-f-]{36}\\.(${Object.values(STORED_EXTENSIONS).filter((extension) => extension !== 'heic').join('|')})$`);
/** A tender's file (docs/29): `org/<organization>/dao/<draft>/<file>.<ext>`, the extension read from its content. */
const DAO_KEY = /^org\/[0-9a-f-]{36}\/dao\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|docx|doc|xlsx)$/;

export function isStorageKey(key: string): boolean {
  return KEY.test(key) || WORKSITE_KEY.test(key) || DAO_KEY.test(key);
}

/** Supabase Storage, or any S3-compatible store. The bucket is private: a signed URL is the only way in. */
export class S3BlobStore implements BlobStore {
  readonly available = true;
  private readonly client: S3Client;

  constructor(
    private readonly config: StorageConfig['s3'],
    options: { requestTimeoutMs?: number } = {},
  ) {
    this.client = new S3Client({
      ...(options.requestTimeoutMs ? { requestHandler: { requestTimeout: options.requestTimeoutMs } } : {}),
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  }

  async put(key: string, bytes: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.config.bucket, Key: key, Body: bytes, ContentType: contentType }),
    );
  }

  signedUrl(key: string, ttlSeconds: number, contentType: string): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        ResponseContentType: contentType,
        ResponseContentDisposition: dispositionFor(contentType),
        // As the API's own answers: a company's file is kept by no cache. Signed with the rest, whenever the file was sent.
        ResponseCacheControl: 'no-store',
      }),
      { expiresIn: ttlSeconds },
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }

  async get(key: string, signal?: AbortSignal): Promise<Buffer | null> {
    try {
      const object = await this.client.send(new GetObjectCommand({ Bucket: this.config.bucket, Key: key }), { abortSignal: signal });
      return object.Body ? Buffer.from(await object.Body.transformToByteArray()) : null;
    } catch (error) {
      if ((error as { name?: string }).name === 'NoSuchKey') {
        return null;
      }
      throw error;
    }
  }
}

/**
 * A folder on this machine, for development. Its URLs point back to this API
 * (`GET /files/raw`), signed the same way an S3 URL is: a key, an expiry, and
 * an HMAC nobody can forge without the secret.
 */
export class LocalBlobStore implements BlobStore {
  readonly available = true;
  private readonly root: string;

  constructor(private readonly config: StorageConfig['local']) {
    this.root = resolve(config.directory);
  }

  private pathOf(key: string): string {
    if (!isStorageKey(key)) {
      // Not the key itself: it holds the file's name.
      throw new Error('Not a storage key');
    }
    return join(this.root, key);
  }

  async put(key: string, bytes: Buffer, contentType: string): Promise<void> {
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    // Written aside, then renamed: a reader never sees half a file, even when it is rewritten.
    for (const [target, content] of [[`${path}.type`, contentType], [path, bytes]] as const) {
      const aside = `${target}.${randomUUID()}.tmp`;
      try {
        await writeFile(aside, content);
        await rename(aside, target);
      } catch (error) {
        await rm(aside, { force: true });
        throw error;
      }
    }
  }

  async signedUrl(key: string, ttlSeconds: number, _contentType?: string): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
    const query = new URLSearchParams({ key, expires: String(expires), signature: this.sign(key, expires) });
    return `${this.config.publicUrl}/files/raw?${query.toString()}`;
  }

  async delete(key: string): Promise<void> {
    const path = this.pathOf(key);
    await rm(path, { force: true });
    await rm(`${path}.type`, { force: true });
  }

  async get(key: string, signal?: AbortSignal): Promise<Buffer | null> {
    try {
      return await readFile(this.pathOf(key), { signal });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  /** The bytes and their type, if the URL is genuine and not expired; null otherwise. */
  async read(
    key: string,
    expires: number,
    signature: string,
    now = Math.floor(Date.now() / 1000),
  ): Promise<{ bytes: Buffer; contentType: string } | null> {
    if (!isStorageKey(key) || !Number.isFinite(expires) || expires < now) {
      return null;
    }
    const expected = Buffer.from(this.sign(key, expires));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      return null;
    }
    try {
      const path = this.pathOf(key);
      return { bytes: await readFile(path), contentType: await readFile(`${path}.type`, 'utf8') };
    } catch {
      return null;
    }
  }

  private sign(key: string, expires: number): string {
    return createHmac('sha256', this.config.signingSecret).update(`${key}:${expires}`).digest('base64url');
  }
}

/** No storage configured — production before Supabase Storage is set up. */
export class NoBlobStore implements BlobStore {
  readonly available = false;

  put(): Promise<void> {
    return Promise.reject(new Error('No file storage is configured'));
  }

  signedUrl(): Promise<string> {
    return Promise.reject(new Error('No file storage is configured'));
  }

  delete(): Promise<void> {
    return Promise.resolve();
  }

  get(): Promise<Buffer | null> {
    return Promise.resolve(null);
  }
}

export function blobStoreFor(config: StorageConfig): BlobStore {
  switch (config.driver) {
    case 's3':
      return new S3BlobStore(config.s3);
    case 'local':
      return new LocalBlobStore(config.local);
    default:
      return new NoBlobStore();
  }
}
