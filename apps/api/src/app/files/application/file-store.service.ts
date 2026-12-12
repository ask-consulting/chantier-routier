import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileKind, IStoredFile, type StorageLevel, storageLevel } from '@chantia/shared';
import { StorageConfig } from '@config/storage.config';
import {
  BLOB_STORE,
  BlobStore,
  CLAIMED_FILE_KINDS,
  ClaimedFileKind,
  FILE_REPOSITORY,
  FileRepositoryPort,
  FileStore,
  SpaceUsed,
  UNCLAIMED_FILE_GRACE_DAYS,
} from '../domain/file.ports';

/** At most this many per kind and per run: a backlog clears over a few days, never in one long run. */
export const PURGE_BATCH = 500;

/**
 * What other modules may ask of the files — through `FILE_STORE`, without
 * importing this module: that a file was sent to a worksite as a given kind,
 * and a short-lived link to it once they have checked their own permission.
 */
@Injectable()
export class FileStoreService implements FileStore {
  private readonly logger = new Logger(FileStoreService.name);
  private readonly ttlSeconds: number;
  private readonly limitBytes: number;

  constructor(
    @Inject(BLOB_STORE) private readonly blobs: BlobStore,
    @Inject(FILE_REPOSITORY) private readonly files: FileRepositoryPort,
    config: ConfigService,
  ) {
    const storage = config.getOrThrow<StorageConfig>('storage');
    this.ttlSeconds = storage.urlTtlSeconds;
    this.limitBytes = storage.quotaBytes;
  }

  spaceUsed(): Promise<SpaceUsed> {
    return this.files.spaceUsed();
  }

  async levelWith(bytes: number): Promise<StorageLevel> {
    return storageLevel((await this.files.usedBytes()) + bytes, this.limitBytes);
  }

  findForWorksite(fileId: string, worksiteId: string, kind: FileKind, uploadedById?: string): Promise<IStoredFile | null> {
    return this.files.findForWorksite(fileId, worksiteId, kind, uploadedById);
  }

  async signedLink(fileId: string, worksiteId: string, kind: FileKind): Promise<{ url: string; expiresAt: string } | null> {
    const record = await this.files.findById(fileId);
    if (!record || record.worksiteId !== worksiteId || record.kind !== kind) {
      return null;
    }
    return {
      url: await this.blobs.signedUrl(record.storageKey, this.ttlSeconds, record.contentType),
      expiresAt: new Date(Date.now() + this.ttlSeconds * 1000).toISOString(),
    };
  }

  async purgeUnclaimed(): Promise<number> {
    // The clock read here, never given: the grace cannot be shortened.
    const now = Date.now();
    let removed = 0;
    let kept = 0;
    for (const kind of CLAIMED_FILE_KINDS) {
      const before = new Date(now - UNCLAIMED_FILE_GRACE_DAYS[kind] * 86_400_000);
      for (const file of await this.files.findUnclaimed(kind, before, PURGE_BATCH)) {
        // The row first, on condition: if an expense claimed it meanwhile, its bytes stay.
        if (!(await this.deleted(file.id, kind))) {
          continue;
        }
        removed += 1;
        try {
          await this.blobs.delete(file.storageKey);
        } catch {
          kept += 1;
        }
      }
    }
    if (kept > 0) {
      // By count only: a key names a company and a file.
      this.logger.warn(`${kept} stored object(s) of removed files could not be deleted`);
    }
    return removed;
  }

  /**
   * The row removed, or kept: claimed meanwhile, or refused by the database —
   * an expense taking it at that very moment meets the foreign key. Kept, it
   * is tried again tomorrow; the purge goes on with the others.
   */
  private async deleted(id: string, kind: ClaimedFileKind): Promise<boolean> {
    try {
      return await this.files.deleteIfUnclaimed(id, kind);
    } catch {
      return false;
    }
  }
}
