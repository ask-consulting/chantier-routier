import { Inject } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { type IStorageUsage, storageLevel } from '@chantia/shared';
import { StorageConfig } from '@config/storage.config';
import { FILE_REPOSITORY, FileRepositoryPort } from '../domain/file.ports';

export class GetStorageUsageQuery {}

/**
 * What the caller's company keeps, its tender drafts included, against its
 * limit: the count a tender is refused on. A photo is refused on the files
 * alone, so this may say `full` a little early — never late.
 */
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
    const { files, drafts } = await this.files.spaceUsed();
    const usedBytes = files + drafts;
    return { usedBytes, limitBytes: this.limitBytes, level: storageLevel(usedBytes, this.limitBytes) };
  }
}
