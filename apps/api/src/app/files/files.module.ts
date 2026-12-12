import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CqrsModule } from '@nestjs/cqrs';
import { StorageConfig } from '@config/storage.config';
import { FileStoreService } from './application/file-store.service';
import { GetFileLinkHandler, UploadFileHandler } from './application/file.handlers';
import { GetStorageUsageHandler } from './application/storage-usage.handler';
import { BLOB_STORE, FILE_REPOSITORY, FILE_STORE } from './domain/file.ports';
import { blobStoreFor } from './infrastructure/blob-stores';
import { FileRepository } from './infrastructure/file.repository';
import { FilesController } from './presentation/files.controller';
import { StorageUsageController } from './presentation/storage-usage.controller';

/**
 * Files sent to a worksite: photos of delivery notes, schedules of prices,
 * plans. Global, so that a module writing about a delivery can check its photo
 * through `FILE_STORE` without importing this one.
 */
@Global()
@Module({
  imports: [CqrsModule],
  controllers: [FilesController, StorageUsageController],
  providers: [
    UploadFileHandler,
    GetFileLinkHandler,
    GetStorageUsageHandler,
    FileRepository,
    { provide: FILE_REPOSITORY, useExisting: FileRepository },
    { provide: FILE_STORE, useClass: FileStoreService },
    {
      provide: BLOB_STORE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => blobStoreFor(config.getOrThrow<StorageConfig>('storage')),
    },
  ],
  // The bytes' store: a tender's draft keeps its files there too, apart from `files` (docs/29).
  exports: [FILE_STORE, BLOB_STORE],
})
export class FilesModule {}
