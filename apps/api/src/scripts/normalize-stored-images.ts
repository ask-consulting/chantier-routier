import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app/app.module';
import { IMAGE_TYPES, normalizeStoredImages, StoredImages } from '../app/files/application/normalize-stored-images';
import { BLOB_STORE, BlobStore } from '../app/files/domain/file.ports';
import { PrismaService } from '../app/shared/prisma/prisma.service';

/**
 * Normalizes the photos stored before uploads were: the same cleaning as a
 * photo sent today, on every company's files.
 *
 * A dry run unless `--apply` is given. Prints counts only.
 *
 *   pnpm --filter @chantia/api images:normalize            # what it would do
 *   pnpm --filter @chantia/api images:normalize -- --apply # does it
 */
async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['warn', 'error'] });
  try {
    const blobs = app.get<BlobStore>(BLOB_STORE);
    if (!blobs.available) {
      console.error('✗ No file storage is configured');
      process.exitCode = 1;
      return;
    }
    // The base client: every company's rows, on purpose — no tenant in a maintenance run.
    const prisma = app.get(PrismaService);
    const images: StoredImages = {
      page: (after, take) =>
        prisma.storedFile.findMany({
          where: { contentType: { in: IMAGE_TYPES }, ...(after ? { id: { gt: after } } : {}) },
          select: { id: true, storageKey: true, contentType: true, size: true },
          orderBy: { id: 'asc' },
          take,
        }),
      setSize: async (id, size) => {
        await prisma.storedFile.update({ where: { id }, data: { size } });
      },
    };
    const tally = await normalizeStoredImages(images, blobs, apply);
    console.log(`${apply ? 'Applied' : 'Dry run (--apply to write)'}: ${JSON.stringify(tally)}`);
  } finally {
    await app.close();
  }
}

main().catch((error: unknown) => {
  console.error('✗', error instanceof Error ? error.message : error);
  process.exit(1);
});
