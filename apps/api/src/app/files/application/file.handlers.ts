import { randomUUID } from 'node:crypto';
import { Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  grantAllowsEvery,
  IAccessGrant,
  isFileKind,
  isUploadableFileKind,
  isFreeFileKind,
  IStoredFile,
  IStoredFileLink,
  MAX_FILE_BYTES,
  sniffFileType,
  uploadPermissionsOf, fileKindAccepts } from '@chantia/shared';
import { StorageConfig } from '@config/storage.config';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  FileTooLargeException,
  FileKindForbiddenException,
  HeicNotSupportedException,
  InvalidFileKindException,
  MissingFileException,
  StorageUnavailableException,
  StorageQuotaExceededException,
  UnsupportedFileException,
} from '../domain/file.exceptions';
import { BLOB_STORE, BlobStore, FILE_REPOSITORY, FileRepositoryPort, StoredFileRecord } from '../domain/file.ports';
import { normalizeImage, UnreadableImageError } from '../domain/image-metadata';
import { worksiteStorageKey } from '../domain/storage-key';

/** A photo is kept as `normalizeImage` leaves it; a photo whose structure does not hold is refused. */
function kept(bytes: Buffer, type: string): Buffer {
  try {
    const normalized = normalizeImage(bytes, type);
    return normalized === bytes ? bytes : Buffer.from(normalized.buffer, normalized.byteOffset, normalized.length);
  } catch (error) {
    if (error instanceof UnreadableImageError) {
      throw new UnsupportedFileException();
    }
    throw error;
  }
}

export class UploadFileCommand {
  constructor(
    public readonly caller: { id: string; organizationId: string; grant: IAccessGrant },
    public readonly worksiteId: string,
    public readonly file: { bytes: Buffer; name: string; kind?: string } | null,
  ) {}
}

export class GetFileLinkQuery {
  constructor(public readonly id: string) {}
}

const toFile = ({ storageKey: _key, ...file }: StoredFileRecord): IStoredFile => file;

/** A name kept for display only: no path, no control character, not endless. */
export function displayName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // Control characters, and the ones that reverse the reading order — the
  // latter make `gpj.exe` read as `exe.jpg`.
  // eslint-disable-next-line no-control-regex
  const clean = base.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  return (clean || 'fichier').slice(0, 200);
}

/**
 * Keeps a file sent to a worksite.
 *
 * What it is comes from its first bytes, not from its name or the type the
 * client claims. The key starts with `org/<organization>/`, then the
 * worksite's id, a random one and the extension of the type read: nothing in
 * it comes from the sender, and two companies never share a prefix.
 */
@CommandHandler(UploadFileCommand)
export class UploadFileHandler implements ICommandHandler<UploadFileCommand> {
  private readonly quotaBytes: number;

  constructor(
    @Inject(BLOB_STORE) private readonly blobs: BlobStore,
    @Inject(FILE_REPOSITORY) private readonly files: FileRepositoryPort,
    config: ConfigService,
  ) {
    this.quotaBytes = config.getOrThrow<StorageConfig>('storage').quotaBytes;
  }

  async execute({ caller, worksiteId, file }: UploadFileCommand): Promise<IStoredFile> {
    if (!this.blobs.available) {
      throw new StorageUnavailableException();
    }
    if (!file || file.bytes.length === 0) {
      throw new MissingFileException();
    }
    const kind = file.kind;
    // A kind only a validation attaches is no kind `/files` takes: refused as unknown.
    if (!isFileKind(kind) || !isUploadableFileKind(kind)) {
      throw new InvalidFileKindException();
    }
    // `file:upload` was checked by the guard; what the kind adds, here — 403,
    // since the worksite is visible to the caller.
    if (!grantAllowsEvery(caller.grant, uploadPermissionsOf(kind), worksiteId)) {
      throw new FileKindForbiddenException();
    }
    if (file.bytes.length > MAX_FILE_BYTES) {
      throw new FileTooLargeException(MAX_FILE_BYTES);
    }
    const type = sniffFileType(file.bytes, file.name);
    if (type === 'image/heic') {
      throw new HeicNotSupportedException();
    }
    // A kind that takes photos only refuses the rest, whatever its name says.
    if (!type || !fileKindAccepts(kind, type)) {
      throw new UnsupportedFileException();
    }
    const bytes = kept(file.bytes, type);
    // The guard checked it already; the write must not rely on that alone.
    if (!(await this.files.worksiteIsLive(worksiteId))) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    // Read, then write: two uploads at the same moment can pass the quota by a
    // file each. A few megabytes over a limit meant for hundreds is acceptable.
    if ((await this.files.usedBytes()) + bytes.length > this.quotaBytes) {
      throw new StorageQuotaExceededException();
    }

    const id = randomUUID();
    const storageKey = worksiteStorageKey(caller.organizationId, worksiteId, id, type);
    await this.blobs.put(storageKey, bytes, type);
    try {
      return toFile(
        await this.files.create({
          id,
          organizationId: caller.organizationId,
          worksiteId,
          kind,
          storageKey,
          contentType: type,
          size: bytes.length,
          originalName: displayName(file.name),
          uploadedById: caller.id,
        }),
      );
    } catch (error) {
      // No row, no bytes: an object nothing points to is a leak nobody would find.
      await this.blobs.delete(storageKey).catch(() => undefined);
      throw error;
    }
  }
}

/** A file, and a URL to read it for a few minutes — only once the guard let the caller see its worksite. */
@QueryHandler(GetFileLinkQuery)
export class GetFileLinkHandler implements IQueryHandler<GetFileLinkQuery> {
  private readonly ttlSeconds: number;

  constructor(
    @Inject(BLOB_STORE) private readonly blobs: BlobStore,
    @Inject(FILE_REPOSITORY) private readonly files: FileRepositoryPort,
    config: ConfigService,
  ) {
    this.ttlSeconds = config.getOrThrow<StorageConfig>('storage').urlTtlSeconds;
  }

  async execute({ id }: GetFileLinkQuery): Promise<IStoredFileLink> {
    const record = await this.files.findById(id);
    // A business document's file is served by that document's route, under its
    // permission: here, it does not exist.
    if (!record || !isFreeFileKind(record.kind)) {
      throw new ResourceNotFoundException('File', id);
    }
    const url = await this.blobs.signedUrl(record.storageKey, this.ttlSeconds, record.contentType);
    return {
      ...toFile(record),
      url,
      expiresAt: new Date(Date.now() + this.ttlSeconds * 1000).toISOString(),
    };
  }
}
