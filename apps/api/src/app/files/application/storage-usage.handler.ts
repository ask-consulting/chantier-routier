import { Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { type IStorageUsage, storageLevel } from '@chantia/shared';
import { StorageConfig } from '@config/storage.config';
import { FILE_REPOSITORY, FileRepositoryPort } from '../domain/file.ports';

export class GetStorageUsageQuery {}

/** What the caller's company keeps, against the limit an upload is refused on: the same count, the same limit. */
@QueryHandler(GetStorageUsageQuery)
export class GetStorageUsageHandler implements IQueryHandler<GetStorageUsageQuery> {
  private readonly limitBytes: number;

  constructor(
    @Inject(FILE_REPOSITORY) private readonly files: FileRepositoryPort,
    config: ConfigService,
  ) {
    this.limitBytes = config.getOrThrow<StorageConfig>('storage').quotaBytes;
  }

  async execute(): Promise<IStorageUsage> {
    const usedBytes = await this.files.usedBytes();
    return { usedBytes, limitBytes: this.limitBytes, level: storageLevel(usedBytes, this.limitBytes) };
  }
}
