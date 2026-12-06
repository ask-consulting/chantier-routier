import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import storageConfig, { StorageConfig } from '@config/storage.config';
import { BLOB_STORE } from '../app/files/domain/file.ports';
import { blobStoreFor } from '../app/files/infrastructure/blob-stores';
import { PrismaService } from '../app/shared/prisma/prisma.service';

const ENV = process.env.NODE_ENV;

/** Past this many pixels, an image is not decoded at all — counted as undecodable. */
export const MAX_DECODED_PIXELS = 50_000_000;

/** Decoded in full: a file that would no longer open is not written. */
export async function decodesFully(bytes: Buffer): Promise<boolean> {
  try {
    await sharp(bytes, { failOn: 'error', limitInputPixels: MAX_DECODED_PIXELS }).raw().toBuffer();
    return true;
  } catch {
    return false;
  }
}

/**
 * Only what the script needs: the configuration, the base Prisma client and the
 * file storage. Not `AppModule`, whose start-up runs the daily purge and the
 * demo refresh: a dry run must write nothing, and closing must cut nothing short.
 */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, envFilePath: !ENV ? '.env' : `.env.${ENV}`, load: [storageConfig] })],
  providers: [
    PrismaService,
    {
      provide: BLOB_STORE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => blobStoreFor(config.getOrThrow<StorageConfig>('storage')),
    },
  ],
})
export class NormalizeStoredImagesModule {}
