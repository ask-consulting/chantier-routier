import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigService } from '@nestjs/config';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { baseGrant, Permission, MAX_FILE_BYTES, UserRole } from '@chantia/shared';
import { storageConfigFrom } from '@config/storage.config';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { displayName, GetFileLinkHandler, GetFileLinkQuery, UploadFileCommand, UploadFileHandler } from './application/file.handlers';
import {
  FileTooLargeException,
  FileKindForbiddenException,
  HeicNotSupportedException,
  InvalidFileKindException,
  MissingFileException,
  StorageQuotaExceededException,
  StorageUnavailableException,
  UnsupportedFileException,
} from './domain/file.exceptions';
import { GetStorageUsageHandler } from './application/storage-usage.handler';
import { FileStoreService, PURGE_BATCH } from './application/file-store.service';
import { dispositionFor } from './domain/file.ports';
import { blobStoreFor, isStorageKey, LocalBlobStore, NoBlobStore, S3BlobStore } from './infrastructure/blob-stores';
import { FileRepository } from './infrastructure/file.repository';
import { FilesController } from './presentation/files.controller';

/**
 * Files sent to a worksite.
 *
 *   1. **What a file is comes from its bytes**, never from its name.
 *   2. **The key is ours**: organization, worksite, a random id — so two
 *      companies never share a folder, and nothing the sender typed reaches it.
 *   3. **A file is read through a URL that expires**, and a forged one reads nothing.
 *   4. **No storage, no upload**: production without a bucket refuses, rather
 *      than keeping files on a disk wiped at the next deploy.
 */

const ORG = '0de00000-0000-4000-8000-000000000001';
const WS = '11111111-1111-4111-8111-111111111111';
/** The smallest JPEG whose structure holds: start, a frame, a scan of one byte, end — kept as it is. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9]);
const caller = {
  id: '22222222-2222-4222-8222-222222222222',
  organizationId: ORG,
  grant: baseGrant(UserRole.SITE_MANAGER, 'all'),
};

const blobs = { available: true, put: vi.fn(), signedUrl: vi.fn(), delete: vi.fn(), get: vi.fn() };
const files = {
  create: vi.fn(),
  findById: vi.fn(),
  findForWorksite: vi.fn(),
  worksiteIsLive: vi.fn(),
  usedBytes: vi.fn(),
  spaceUsed: vi.fn(),
  findUnclaimed: vi.fn(),
  deleteIfUnclaimed: vi.fn(),
};
const QUOTA = 1000;
const storage = { getOrThrow: () => ({ urlTtlSeconds: 600, quotaBytes: QUOTA }) } as unknown as ConfigService;
const upload = new UploadFileHandler(blobs, files, storage);
const record = (over = {}) => ({
  id: 'f',
  worksiteId: WS,
  kind: 'site_photo',
  storageKey: `${ORG}/${WS}/f`,
  contentType: 'image/jpeg',
  size: JPEG.length,
  originalName: 'bon.jpg',
  createdAt: '2026-12-05T08:00:00.000Z',
  ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  blobs.available = true;
  files.create.mockImplementation(async (data: Record<string, unknown>) => ({ ...data, createdAt: '2026-12-05T08:00:00.000Z' }));
  files.worksiteIsLive.mockResolvedValue(true);
  files.usedBytes.mockResolvedValue(0);
});

describe('the space a company has left', () => {
  it('says what is used, the tender drafts with it, against the limit', async () => {
    const limit = 100 * MAX_FILE_BYTES;
    const usage = new GetStorageUsageHandler(files, { getOrThrow: () => ({ quotaBytes: limit }) } as unknown as ConfigService);
    files.spaceUsed.mockResolvedValueOnce({ files: limit * 0.5, drafts: limit * 0.3 });
    expect(await usage.execute()).toEqual({ usedBytes: limit * 0.8, limitBytes: limit, level: 'low' });
  });
});

describe('sending a file', () => {
  it('keeps it under org / organization / worksites / worksite, typed by its bytes — never a name, a « .. » nor a « / » sent', async () => {
    const file = await upload.execute(new UploadFileCommand(caller, WS, { bytes: JPEG, name: '../../bon de livraison.png', kind: 'site_photo' }));

    const [key, bytes, type] = blobs.put.mock.calls[0]!;
    expect(key).toMatch(new RegExp(`^org/${ORG}/worksites/${WS}/[0-9a-f-]{36}\\.jpg$`));
    expect(key).not.toMatch(/bon|livraison|\.\.|png/);
    expect(key.split('/')).toHaveLength(5);
    expect(isStorageKey(key)).toBe(true);
    expect(bytes).toEqual(JPEG);
    expect(type).toBe('image/jpeg');
    expect(file).toEqual({
      id: key.split('/')[4]!.replace(/\.jpg$/, ''),
      organizationId: ORG,
      worksiteId: WS,
      kind: 'site_photo',
      contentType: 'image/jpeg',
      size: JPEG.length,
      originalName: 'bon de livraison.png',
      uploadedById: caller.id,
      createdAt: '2026-12-05T08:00:00.000Z',
    });
    expect(file).not.toHaveProperty('storageKey');
  });

  it('keeps a photo without what the camera wrote around it, and counts what is kept', async () => {
    const comment = Buffer.from([0xff, 0xfe, 0x00, 0x0a, ...Buffer.from('SENTINEL')]);
    const sent = Buffer.concat([JPEG.subarray(0, 2), comment, JPEG.subarray(2), Buffer.from('after the end')]);

    const file = await upload.execute(new UploadFileCommand(caller, WS, { bytes: sent, name: 'bon.jpg', kind: 'site_photo' }));

    expect(blobs.put.mock.calls[0]![1]).toEqual(JPEG);
    expect(file.size).toBe(JPEG.length);
    expect(files.create.mock.calls[0]![0]).toMatchObject({ size: JPEG.length });
  });

  it('refuses a photo whose structure does not hold, before writing anything', async () => {
    const broken = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 0x00]);
    await expect(
      upload.execute(new UploadFileCommand(caller, WS, { bytes: broken, name: 'bon.jpg', kind: 'site_photo' })),
    ).rejects.toBeInstanceOf(UnsupportedFileException);
    expect(blobs.put).not.toHaveBeenCalled();
    expect(files.create).not.toHaveBeenCalled();
  });

  it('refuses nothing, too much, an iPhone photo, and anything else', async () => {
    const send = (bytes: Buffer | null, name = 'x', kind: string | null = 'site_photo') =>
      upload.execute(new UploadFileCommand(caller, WS, bytes ? { bytes, name, kind: kind ?? undefined } : null));
    await expect(send(null)).rejects.toBeInstanceOf(MissingFileException);
    await expect(send(Buffer.alloc(0))).rejects.toBeInstanceOf(MissingFileException);
    await expect(send(Buffer.concat([JPEG, Buffer.alloc(MAX_FILE_BYTES)]))).rejects.toBeInstanceOf(FileTooLargeException);
    await expect(send(Buffer.from([0, 0, 0, 24, ...Buffer.from('ftypheic')]))).rejects.toBeInstanceOf(
      HeicNotSupportedException,
    );
    await expect(send(Buffer.from('MZ'), 'setup.exe')).rejects.toBeInstanceOf(UnsupportedFileException);
    // What it is for must be said, and known.
    await expect(send(JPEG, 'bon.jpg', null)).rejects.toBeInstanceOf(InvalidFileKindException);
    await expect(send(JPEG, 'bon.jpg', 'toString')).rejects.toBeInstanceOf(InvalidFileKindException);
    // A tender file's document is attached by its validation alone.
    await expect(send(Buffer.from('%PDF-1.7\n%%EOF', 'latin1'), 'cps.pdf', 'dao_document')).rejects.toBeInstanceOf(InvalidFileKindException);
    expect(blobs.put).not.toHaveBeenCalled();
  });

  it('keeps a journal photo a photo: a PDF sent as one is refused, the same PDF as a report is kept', async () => {
    const pdf = Buffer.from('%PDF-1.7\n%%EOF', 'latin1');
    await expect(upload.execute(new UploadFileCommand(caller, WS, { bytes: pdf, name: 'p.pdf', kind: 'journal_photo' }))).rejects.toBeInstanceOf(
      UnsupportedFileException,
    );
    expect(blobs.put).not.toHaveBeenCalled();
    await expect(upload.execute(new UploadFileCommand(caller, WS, { bytes: pdf, name: 'r.pdf', kind: 'report' }))).resolves.toMatchObject({
      contentType: 'application/pdf',
    });
    await expect(upload.execute(new UploadFileCommand(caller, WS, { bytes: JPEG, name: 'p.jpg', kind: 'journal_photo' }))).resolves.toMatchObject({
      kind: 'journal_photo',
    });
  });

  it('checks the worksite again before writing: another company’s, or a deleted one, is not found', async () => {
    files.worksiteIsLive.mockResolvedValue(false);
    await expect(
      upload.execute(new UploadFileCommand(caller, WS, { bytes: JPEG, name: 'bon.jpg', kind: 'site_photo' })),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(blobs.put).not.toHaveBeenCalled();
  });

  it('stops at the company’s quota', async () => {
    files.usedBytes.mockResolvedValue(QUOTA - JPEG.length + 1);
    await expect(
      upload.execute(new UploadFileCommand(caller, WS, { bytes: JPEG, name: 'bon.jpg', kind: 'site_photo' })),
    ).rejects.toBeInstanceOf(StorageQuotaExceededException);
    files.usedBytes.mockResolvedValue(QUOTA - JPEG.length);
    await expect(upload.execute(new UploadFileCommand(caller, WS, { bytes: JPEG, name: 'bon.jpg', kind: 'site_photo' }))).resolves.toBeTruthy();
  });

  it('wants the worksite managed to send its plan — not to send a photo', async () => {
    const foreman = { ...caller, grant: baseGrant(UserRole.FOREMAN, [WS]) };
    await expect(
      upload.execute(new UploadFileCommand(foreman, WS, { bytes: JPEG, name: 'plan.jpg', kind: 'plan' })),
    ).rejects.toBeInstanceOf(FileKindForbiddenException);
    await expect(
      upload.execute(new UploadFileCommand(foreman, WS, { bytes: JPEG, name: 'photo.jpg', kind: 'site_photo' })),
    ).resolves.toMatchObject({ kind: 'site_photo' });
    await expect(
      upload.execute(new UploadFileCommand(caller, WS, { bytes: JPEG, name: 'plan.jpg', kind: 'plan' })),
    ).resolves.toMatchObject({ kind: 'plan' });
  });

  it('sends a plan with worksite:manage on that worksite only — not on another one', async () => {
    const elsewhere = {
      ...caller,
      grant: { accesses: [{ permissions: [Permission.WORKSITE_READ, Permission.WORKSITE_MANAGE], allWorksites: false, worksiteIds: ['other'] }] },
    };
    await expect(
      upload.execute(new UploadFileCommand(elsewhere, WS, { bytes: JPEG, name: 'plan.jpg', kind: 'plan' })),
    ).rejects.toBeInstanceOf(FileKindForbiddenException);

    const here = {
      ...caller,
      grant: { accesses: [{ permissions: [Permission.WORKSITE_READ, Permission.WORKSITE_MANAGE], allWorksites: false, worksiteIds: [WS] }] },
    };
    await expect(
      upload.execute(new UploadFileCommand(here, WS, { bytes: JPEG, name: 'plan.jpg', kind: 'plan' })),
    ).resolves.toMatchObject({ kind: 'plan' });
  });

  it('refuses every file when no storage is configured', async () => {
    blobs.available = false;
    await expect(
      upload.execute(new UploadFileCommand(caller, WS, { bytes: JPEG, name: 'bon.jpg', kind: 'site_photo' })),
    ).rejects.toBeInstanceOf(StorageUnavailableException);
  });

  it('removes the bytes when the row cannot be written', async () => {
    files.create.mockRejectedValue(new Error('db down'));
    blobs.delete.mockResolvedValue(undefined);

    await expect(upload.execute(new UploadFileCommand(caller, WS, { bytes: JPEG, name: 'bon.jpg', kind: 'site_photo' }))).rejects.toThrow(
      'db down',
    );
    expect(blobs.delete).toHaveBeenCalledWith(blobs.put.mock.calls[0]![0]);
  });

  it('keeps a name fit for display only', () => {
    expect(displayName('C:\\Users\\chef\\bon.jpg')).toBe('bon.jpg');
    expect(displayName('bo\u0000n.jpg')).toBe('bon.jpg');
    expect(displayName('   ')).toBe('fichier');
    expect(displayName('x'.repeat(300))).toHaveLength(200);
    // Right-to-left override: « bon\u202Egpj.exe » would read as « bonexe.jpg ».
    expect(displayName('bon\u202egpj.exe')).toBe('bongpj.exe');
    expect(displayName('\u2066a\u2069\u200fb')).toBe('ab');
  });
});

describe('reading a file', () => {
  const link = new GetFileLinkHandler(blobs, files, storage);

  it('hands a URL that expires, never the storage key', async () => {
    files.findById.mockResolvedValue(record());
    blobs.signedUrl.mockResolvedValue('https://bucket/signed');

    const answer = await link.execute(new GetFileLinkQuery('f'));

    expect(blobs.signedUrl).toHaveBeenCalledWith(`${ORG}/${WS}/f`, 600, 'image/jpeg');
    expect(answer).toMatchObject({ id: 'f', url: 'https://bucket/signed' });
    expect(answer).not.toHaveProperty('storageKey');
    expect(Date.parse(answer.expiresAt) - Date.now()).toBeGreaterThan(590_000);
  });

  it('answers 404 for a business document’s file: its own route serves it, under its permission', async () => {
    files.findById.mockResolvedValue(record({ kind: 'delivery_note' }));
    await expect(link.execute(new GetFileLinkQuery('f'))).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(blobs.signedUrl).not.toHaveBeenCalled();
  });

  it('answers 404 for a tender file’s document: never served by /files', async () => {
    files.findById.mockResolvedValue(record({ kind: 'dao_document', contentType: 'application/pdf' }));
    await expect(link.execute(new GetFileLinkQuery('f'))).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(blobs.signedUrl).not.toHaveBeenCalled();
  });

  it('answers 404 for a file that is not there — or not the caller’s company’s', async () => {
    files.findById.mockResolvedValue(null);
    await expect(link.execute(new GetFileLinkQuery('x'))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});

describe('the local store', () => {
  let directory: string;
  const KEY = `${ORG}/${WS}/33333333-3333-4333-8333-333333333333`;
  const store = async () => {
    directory = await mkdtemp(join(tmpdir(), 'chantia-files-'));
    return new LocalBlobStore({ directory, signingSecret: 'secret', publicUrl: 'http://api.test' });
  };
  afterAll(() => rm(directory, { recursive: true, force: true }));

  it('writes, signs a URL back to the API, reads it, then forgets it', async () => {
    const local = await store();
    await local.put(KEY, JPEG, 'image/jpeg');

    const url = new URL(await local.signedUrl(KEY, 60));
    expect(url.origin + url.pathname).toBe('http://api.test/files/raw');
    const [key, expires, signature] = ['key', 'expires', 'signature'].map((name) => url.searchParams.get(name)!);
    await expect(local.read(key, Number(expires), signature)).resolves.toEqual({ bytes: JPEG, contentType: 'image/jpeg' });

    await expect(local.get(KEY)).resolves.toEqual(JPEG);
    await expect(local.get(KEY, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' });
    await local.delete(KEY);
    await expect(local.read(key, Number(expires), signature)).resolves.toBeNull();
    await expect(local.get(KEY)).resolves.toBeNull();
    await expect(local.get('../escape')).rejects.toThrow('Not a storage key');
    // A tender's file: three ids and the type read from its content — never a name, never a way out.
    const dao = `org/${ORG}/dao/${WS}/33333333-3333-4333-8333-333333333333`;
    expect(isStorageKey(`${dao}.docx`)).toBe(true);
    for (const key of [`${dao}.exe`, `${dao}.pdf/../x`, `org/${ORG}/dao/../${WS}.pdf`, `${dao}`, `org/${ORG}/dao/${WS}/avis.pdf`]) {
      expect(isStorageKey(key)).toBe(false);
    }
    // A worksite's file: the same, under worksites/ — and the local store follows that tree.
    const onSite = `org/${ORG}/worksites/${WS}/33333333-3333-4333-8333-333333333333`;
    expect(isStorageKey(`${onSite}.jpg`)).toBe(true);
    for (const key of [`${onSite}.exe`, `${onSite}.heic`, `${onSite}.jpg/../x`, `org/${ORG}/worksites/../${WS}.jpg`, onSite, `org/${ORG}/worksites/${WS}/bon.jpg`, `org/${ORG}/dao/${WS}/33333333-3333-4333-8333-333333333333.jpg`]) {
      expect(isStorageKey(key)).toBe(false);
    }
    await local.put(`${onSite}.jpg`, JPEG, 'image/jpeg');
    await expect(local.get(`${onSite}.jpg`)).resolves.toEqual(JPEG);
    await local.delete(`${onSite}.jpg`);
    await expect(local.get(`${onSite}.jpg`)).resolves.toBeNull();
  });

  it('writes aside then renames: a rewrite leaves no half file and no file aside', async () => {
    const local = await store();
    await local.put(KEY, JPEG, 'image/jpeg');
    await local.put(KEY, Buffer.from('second'), 'image/png');
    await expect(local.get(KEY)).resolves.toEqual(Buffer.from('second'));
    const folder = join(directory, ORG, WS);
    expect((await readdir(folder)).sort()).toEqual([KEY.split('/')[2], `${KEY.split('/')[2]}.type`]);
    // A write that fails leaves nothing aside either.
    await rm(folder, { recursive: true });
    await mkdir(join(folder, KEY.split('/')[2]!), { recursive: true });
    await expect(local.put(KEY, JPEG, 'image/jpeg')).rejects.toThrow();
    expect((await readdir(folder)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('reads nothing with a forged signature, an expired link, or a key that is not ours', async () => {
    const local = await store();
    await local.put(KEY, JPEG, 'image/jpeg');
    const url = new URL(await local.signedUrl(KEY, 60));
    const expires = Number(url.searchParams.get('expires'));
    const signature = url.searchParams.get('signature')!;

    await expect(local.read(KEY, expires, `${signature}x`)).resolves.toBeNull();
    await expect(local.read(KEY, expires, 'short')).resolves.toBeNull();
    await expect(local.read(KEY, expires + 1, signature)).resolves.toBeNull();
    await expect(local.read(KEY, expires, signature, expires + 1)).resolves.toBeNull();
    await expect(local.read('../../etc/passwd', expires, signature)).resolves.toBeNull();
    await expect(local.put('../escape', JPEG, 'image/jpeg')).rejects.toThrow('Not a storage key');
  });
});

describe('choosing the store', () => {
  it('shows a photo or a PDF in the page, and downloads a spreadsheet', () => {
    expect(dispositionFor('image/jpeg')).toBe('inline');
    expect(dispositionFor('application/pdf')).toBe('inline');
    expect(dispositionFor('text/csv')).toBe('attachment');
    expect(dispositionFor('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('attachment');
  });

  it('bounds the life of a link, and wants its own secret for local files in production', () => {
    expect(storageConfigFrom({ FILE_URL_TTL_SECONDS: '5' }).urlTtlSeconds).toBe(60);
    expect(storageConfigFrom({ FILE_URL_TTL_SECONDS: '86400' }).urlTtlSeconds).toBe(3600);
    expect(storageConfigFrom({ FILE_URL_TTL_SECONDS: 'x' }).urlTtlSeconds).toBe(600);
    expect(() => storageConfigFrom({ NODE_ENV: 'production', FILE_STORAGE_DRIVER: 'local' })).toThrow('FILE_URL_SECRET');
    expect(storageConfigFrom({ NODE_ENV: 'production', FILE_STORAGE_DRIVER: 'local', FILE_URL_SECRET: 's' }).driver).toBe(
      'local',
    );
    expect(storageConfigFrom({ FILE_QUOTA_BYTES: '42' }).quotaBytes).toBe(42);
  });

  it('keeps files on disk in development, refuses them in production unless a bucket is set', () => {
    expect(storageConfigFrom({}).driver).toBe('local');
    expect(storageConfigFrom({ NODE_ENV: 'production' }).driver).toBe('none');
    expect(() => storageConfigFrom({ FILE_STORAGE_DRIVER: 's3', S3_BUCKET: 'b' })).toThrow(
      'S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY',
    );
    const s3 = storageConfigFrom({
      FILE_STORAGE_DRIVER: 's3',
      S3_ENDPOINT: 'https://x.supabase.co/storage/v1/s3',
      S3_BUCKET: 'chantia',
      S3_ACCESS_KEY_ID: 'id',
      S3_SECRET_ACCESS_KEY: 'secret',
    });
    expect(blobStoreFor(s3)).toBeInstanceOf(S3BlobStore);
    expect(blobStoreFor(storageConfigFrom({}))).toBeInstanceOf(LocalBlobStore);
    expect(blobStoreFor(storageConfigFrom({ NODE_ENV: 'production' }))).toBeInstanceOf(NoBlobStore);
  });

  it('signs an S3 URL that expires, without sending anything', async () => {
    const s3 = new S3BlobStore({
      endpoint: 'https://x.supabase.co/storage/v1/s3',
      region: 'eu-north-1',
      bucket: 'chantia',
      accessKeyId: 'id',
      secretAccessKey: 'secret',
    });
    const url = new URL(await s3.signedUrl(`${ORG}/${WS}/f`, 600, 'text/csv'));
    expect(url.pathname).toBe(`/storage/v1/s3/chantia/${ORG}/${WS}/f`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(url.searchParams.get('response-content-type')).toBe('text/csv');
    expect(url.searchParams.get('response-content-disposition')).toBe('attachment');
    // Kept by no cache, whatever the file is — and signed with it: a link without it is another link.
    for (const [type, disposition] of [['image/jpeg', 'inline'], ['application/pdf', 'inline'], ['text/csv', 'attachment']]) {
      const { searchParams } = new URL(await s3.signedUrl(`${ORG}/${WS}/f`, 600, type!));
      expect(['cache-control', 'content-type', 'content-disposition'].map((name) => searchParams.get(`response-${name}`))).toEqual(['no-store', type, disposition]);
    }
  });

  it('refuses to put anything without storage', async () => {
    const none = new NoBlobStore();
    expect(none.available).toBe(false);
    await expect(none.put()).rejects.toThrow();
    await expect(none.signedUrl()).rejects.toThrow();
    await expect(none.delete()).resolves.toBeUndefined();
    await expect(none.get()).resolves.toBeNull();
  });

  it('reads an S3 object back, and says when there is none', async () => {
    const s3 = new S3BlobStore({ endpoint: 'https://s3.test', region: 'r', bucket: 'b', accessKeyId: 'i', secretAccessKey: 's' });
    const send = vi.fn();
    (s3 as unknown as { client: { send: typeof send } }).client.send = send;
    send.mockResolvedValueOnce({ Body: { transformToByteArray: async () => Uint8Array.from(JPEG) } });
    await expect(s3.get('k')).resolves.toEqual(JPEG);
    send.mockResolvedValueOnce({});
    await expect(s3.get('k')).resolves.toBeNull();
    send.mockRejectedValueOnce(Object.assign(new Error('gone'), { name: 'NoSuchKey' }));
    await expect(s3.get('k')).resolves.toBeNull();
    send.mockRejectedValueOnce(new Error('network'));
    await expect(s3.get('k')).rejects.toThrow('network');
  });
});

describe('FileRepository', () => {
  const row = { ...record(), createdAt: new Date('2026-12-05T08:00:00.000Z'), organizationId: ORG, uploadedById: 'u' };
  const prisma = {
    daoImportFile: { aggregate: vi.fn() },
    storedFile: { create: vi.fn(), findFirst: vi.fn(), aggregate: vi.fn() },
    worksite: { count: vi.fn() },
  };
  const repository = new FileRepository(prisma as unknown as TenantPrismaClient);

  it('writes and reads a file, and checks one belongs to a worksite', async () => {
    prisma.storedFile.create.mockResolvedValue(row);
    prisma.storedFile.findFirst.mockResolvedValueOnce(row).mockResolvedValueOnce(row).mockResolvedValueOnce(null);

    await expect(repository.create({ ...record(), organizationId: ORG, uploadedById: 'u' })).resolves.toMatchObject({
      storageKey: `${ORG}/${WS}/f`,
    });
    await expect(repository.findById('f')).resolves.toMatchObject({ id: 'f' });
    const found = await repository.findForWorksite('f', WS, 'site_photo');
    expect(found).toMatchObject({ id: 'f', worksiteId: WS, kind: 'site_photo' });
    expect(found).not.toHaveProperty('storageKey');
    // A deleted worksite's files are read no more.
    expect(prisma.storedFile.findFirst.mock.calls[0]?.[0]).toEqual({ where: { id: 'f', worksite: { deletedAt: null } } });
    expect(prisma.storedFile.findFirst.mock.calls[1]?.[0]).toEqual({
      where: { id: 'f', worksiteId: WS, kind: 'site_photo', worksite: { deletedAt: null } },
    });
    await expect(repository.findForWorksite('f', 'other', 'plan')).resolves.toBeNull();
  });

  it('knows a live worksite, and what the company keeps', async () => {
    prisma.worksite.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    prisma.storedFile.aggregate.mockResolvedValueOnce({ _sum: { size: 1234 } }).mockResolvedValueOnce({ _sum: { size: null } }).mockResolvedValueOnce({ _sum: { size: 1234 } });
    prisma.daoImportFile.aggregate.mockResolvedValueOnce({ _sum: { size: 100 } });

    await expect(repository.worksiteIsLive(WS)).resolves.toBe(true);
    expect(prisma.worksite.count).toHaveBeenCalledWith({ where: { id: WS, deletedAt: null } });
    await expect(repository.worksiteIsLive('gone')).resolves.toBe(false);
    await expect(repository.usedBytes()).resolves.toBe(1234);
    await expect(repository.usedBytes()).resolves.toBe(0);
    await expect(repository.spaceUsed()).resolves.toEqual({ files: 1234, drafts: 100 });
  });
});

describe('FilesController', () => {
  const commandBus = { execute: vi.fn() };
  const queryBus = { execute: vi.fn() };
  const reply = { header: vi.fn().mockReturnThis(), send: vi.fn() };

  it('takes the one file of a multipart request — or none', async () => {
    const controller = new FilesController(commandBus as never, queryBus as never, blobs);
    const part = { filename: 'bon.jpg', fields: { kind: { value: 'plan' } }, toBuffer: async () => JPEG };
    await controller.upload(caller as never, WS, { file: async () => part } as never);
    await controller.upload(caller as never, WS, { file: async () => undefined } as never);
    await controller.upload(caller as never, WS, { file: async () => Promise.reject(new Error('not multipart')) } as never);

    expect(commandBus.execute.mock.calls.map((call) => (call[0] as UploadFileCommand).file)).toEqual([
      { bytes: JPEG, name: 'bon.jpg', kind: 'plan' },
      null,
      null,
    ]);
    const tooLarge = { filename: 'x', toBuffer: () => Promise.reject(Object.assign(new Error(), { code: 'FST_REQ_FILE_TOO_LARGE' })) };
    await expect(controller.upload(caller as never, WS, { file: async () => tooLarge } as never)).rejects.toBeInstanceOf(
      FileTooLargeException,
    );
    const broken = { filename: 'x', toBuffer: () => Promise.reject(Object.assign(new Error(), { code: 'FST_PARTS_LIMIT' })) };
    await expect(controller.upload(caller as never, WS, { file: async () => broken } as never)).rejects.toBeInstanceOf(
      MissingFileException,
    );
    await expect(
      controller.upload(caller as never, WS, { file: async () => ({ filename: 'x', toBuffer: () => Promise.reject(new Error('disk')) }) } as never),
    ).rejects.toThrow('disk');
  });

  it('serves a local file to a genuine link, and nothing to others or without a local store', async () => {
    const local = { ...blobs, read: vi.fn().mockResolvedValueOnce({ bytes: JPEG, contentType: 'image/jpeg' }).mockResolvedValueOnce(null) };
    const controller = new FilesController(commandBus as never, queryBus as never, local);
    // `resetAllMocks` above wipes the chaining.
    reply.header.mockReturnThis();

    await controller.raw('k', '1', 's', reply as never);
    expect(reply.header).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(reply.header).toHaveBeenCalledWith('Content-Disposition', 'inline');
    expect(reply.header).toHaveBeenCalledWith('Cross-Origin-Resource-Policy', 'cross-origin');
    expect(reply.send).toHaveBeenCalledWith(JPEG);
    await expect(controller.raw('k', '1', 'forged', reply as never)).rejects.toThrow('expired');
    await expect(
      new FilesController(commandBus as never, queryBus as never, blobs).raw('k', '1', 's', reply as never),
    ).rejects.toThrow('expired');
  });

  it('asks for the link of a file', async () => {
    const controller = new FilesController(commandBus as never, queryBus as never, blobs);
    await controller.link('f');
    expect(queryBus.execute.mock.calls[0]?.[0]).toEqual(new GetFileLinkQuery('f'));
  });
});

describe('FileStoreService — for the modules of business documents', () => {
  const service = new FileStoreService(blobs, files, storage);

  it('checks a file was sent to a worksite as that kind', async () => {
    files.findForWorksite.mockResolvedValue({ id: 'f' });
    await expect(service.findForWorksite('f', WS, 'plan')).resolves.toEqual({ id: 'f' });
    expect(files.findForWorksite).toHaveBeenCalledWith('f', WS, 'plan', undefined);
  });

  it('narrows to the account that sent it, when asked', async () => {
    files.findForWorksite.mockResolvedValue(null);
    await expect(service.findForWorksite('f', WS, 'expense_receipt', 'u-1')).resolves.toBeNull();
    expect(files.findForWorksite).toHaveBeenCalledWith('f', WS, 'expense_receipt', 'u-1');
  });

  it('signs a link to a file of that worksite and that kind — the caller has checked its own permission', async () => {
    files.findById.mockResolvedValue(record({ kind: 'delivery_note' }));
    blobs.signedUrl.mockResolvedValue('https://bucket/signed');

    const link = await service.signedLink('f', WS, 'delivery_note');
    expect(link?.url).toBe('https://bucket/signed');
    expect(blobs.signedUrl).toHaveBeenCalledWith(`${ORG}/${WS}/f`, 600, 'image/jpeg');
    // Another worksite's file, or another kind: no link.
    await expect(service.signedLink('f', 'another-worksite', 'delivery_note')).resolves.toBeNull();
    await expect(service.signedLink('f', WS, 'plan')).resolves.toBeNull();

    files.findById.mockResolvedValue(null);
    await expect(service.signedLink('gone', WS, 'delivery_note')).resolves.toBeNull();
  });
  describe('the files sent and never claimed (daily purge)', () => {
    const DAY = 86_400_000;
    const NOW = new Date('2026-12-06T03:00:00Z');
    beforeEach(() => vi.useFakeTimers({ now: NOW, toFake: ['Date'] }));
    afterEach(() => vi.useRealTimers());
    /** Unclaimed receipts, and no journal photo. */
    const receiptsOnly = (rows: { id: string; storageKey: string }[]) =>
      files.findUnclaimed.mockImplementation(async (kind: string) => (kind === 'expense_receipt' ? rows : []));

    it('removes the receipts no expense claimed for seven days — the row on condition, then its bytes', async () => {
      receiptsOnly([
        { id: 'a', storageKey: `${ORG}/${WS}/a` },
        { id: 'b', storageKey: `${ORG}/${WS}/b` },
      ]);
      files.deleteIfUnclaimed.mockResolvedValue(true);

      await expect(service.purgeUnclaimed()).resolves.toBe(2);
      // Its own clock, each kind its own grace; a bounded batch.
      expect(files.findUnclaimed.mock.calls).toEqual([
        ['expense_receipt', new Date(NOW.getTime() - 7 * DAY), PURGE_BATCH],
        ['journal_photo', new Date(NOW.getTime() - 8 * DAY), PURGE_BATCH],
        ['control_photo', new Date(NOW.getTime() - 8 * DAY), PURGE_BATCH],
        ['hse_photo', new Date(NOW.getTime() - 8 * DAY), PURGE_BATCH],
      ]);
      expect(files.deleteIfUnclaimed.mock.calls).toEqual([['a', 'expense_receipt'], ['b', 'expense_receipt']]);
      expect(blobs.delete.mock.calls).toEqual([[`${ORG}/${WS}/a`], [`${ORG}/${WS}/b`]]);
      // The row before the bytes: a row never points at bytes already gone.
      expect(files.deleteIfUnclaimed.mock.invocationCallOrder[0]).toBeLessThan(blobs.delete.mock.invocationCallOrder[0]!);
    });

    it('keeps a receipt an expense claimed meanwhile — its row and its bytes', async () => {
      receiptsOnly([
        { id: 'claimed', storageKey: `${ORG}/${WS}/claimed` },
        { id: 'free', storageKey: `${ORG}/${WS}/free` },
      ]);
      files.deleteIfUnclaimed.mockImplementation(async (id: string) => id === 'free');

      await expect(service.purgeUnclaimed()).resolves.toBe(1);
      expect(blobs.delete.mock.calls).toEqual([[`${ORG}/${WS}/free`]]);
    });

    it('keeps a file the database refuses to remove — an expense taking it at that moment — and goes on with the others', async () => {
      receiptsOnly([
        { id: 'raced', storageKey: `${ORG}/${WS}/raced` },
        { id: 'free', storageKey: `${ORG}/${WS}/free` },
      ]);
      files.deleteIfUnclaimed.mockImplementation(async (id: string) => {
        if (id === 'raced') {
          throw new Error('violates foreign key constraint');
        }
        return true;
      });

      await expect(service.purgeUnclaimed()).resolves.toBe(1);
      expect(blobs.delete.mock.calls).toEqual([[`${ORG}/${WS}/free`]]);
    });

    it('goes on when the bytes cannot be deleted — the row is gone, the rest is purged', async () => {
      receiptsOnly([
        { id: 'a', storageKey: `${ORG}/${WS}/a` },
        { id: 'b', storageKey: `${ORG}/${WS}/b` },
      ]);
      files.deleteIfUnclaimed.mockResolvedValue(true);
      blobs.delete.mockRejectedValueOnce(new Error('bucket unavailable'));

      await expect(service.purgeUnclaimed()).resolves.toBe(2);
      expect(blobs.delete).toHaveBeenCalledTimes(2);
    });

    it('removes the journal photos no note took for eight days — docs/19, rule 5', async () => {
      files.findUnclaimed.mockImplementation(async (kind: string) => (kind === 'journal_photo' ? [{ id: 'p', storageKey: `${ORG}/${WS}/p` }] : []));
      files.deleteIfUnclaimed.mockResolvedValue(true);

      await expect(service.purgeUnclaimed()).resolves.toBe(1);
      expect(files.deleteIfUnclaimed.mock.calls).toEqual([['p', 'journal_photo']]);
      expect(blobs.delete.mock.calls).toEqual([[`${ORG}/${WS}/p`]]);
    });
  });
});
