import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FileKind, IStoredFile } from '@chantia/shared';
import { StorageConfig } from '@config/storage.config';
import { BLOB_STORE, BlobStore, FILE_REPOSITORY, FileRepositoryPort, FileStore } from '../domain/file.ports';

/**
 * What other modules may ask of the files — through `FILE_STORE`, without
 * importing this module: that a file was sent to a worksite as a given kind,
 * and a short-lived link to it once they have checked their own permission.
 */
@Injectable()
export class FileStoreService implements FileStore {
  private readonly ttlSeconds: number;

  constructor(
    @Inject(BLOB_STORE) private readonly blobs: BlobStore,
    @Inject(FILE_REPOSITORY) private readonly files: FileRepositoryPort,
    config: ConfigService,
  ) {
    this.ttlSeconds = config.getOrThrow<StorageConfig>('storage').urlTtlSeconds;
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
}
