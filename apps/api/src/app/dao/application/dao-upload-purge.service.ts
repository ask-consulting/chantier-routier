import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { BLOB_STORE, BlobStore } from '../../files/domain/file.ports';
import { DAO_IMPORT_QUEUE, DaoImportQueue } from '../domain/dao-import.port';

/**
 * Once a day, and at start-up as the daily purge: the drafts left
 * `uploading` — a request cut, a server gone, a deleted one whose files would not go — go,
 * their bytes first, their row only once every byte went. A delete failing
 * again is tried again the next day: nothing in the store is ever without
 * a row naming it, and the store is never listed. Logged by count only.
 */
@Injectable()
export class DaoUploadPurge implements OnApplicationBootstrap {
  private readonly logger = new Logger('DaoUploadPurge');

  constructor(
    @Inject(DAO_IMPORT_QUEUE) private readonly queue: DaoImportQueue,
    @Inject(BLOB_STORE) private readonly blobs: BlobStore,
  ) {}

  onApplicationBootstrap(): void {
    void this.run();
  }

  @Cron('15 3 * * *', { name: 'dao-upload-purge', timeZone: 'Africa/Tunis' })
  async run(): Promise<number> {
    let dropped = 0;
    try {
      // To the last one: those whose bytes will not go never keep the others waiting.
      for (let page = await this.queue.abandoned(); page.length > 0; page = await this.queue.abandoned(page.at(-1)!.id)) {
        for (const { id, storageKeys } of page) {
          const gone = await Promise.all(storageKeys.map((key) => this.blobs.delete(key).then(() => true, () => false)));
          if (gone.every(Boolean)) {
            await this.queue.drop(id);
            dropped += 1;
          }
        }
      }
      this.logger.log(`Daily purge: ${dropped} tender file(s) left while being sent`);
    } catch (error) {
      this.logger.error(`Daily purge of the tender files left while being sent failed: ${error instanceof Error ? error.name : typeof error}`);
    }
    return dropped;
  }
}
