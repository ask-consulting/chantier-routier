import { registerAs } from '@nestjs/config';

/**
 * Where the bytes of a file go.
 *
 * - `s3`: any S3-compatible object storage — Supabase Storage in production
 *   (`docs/03`), MinIO or R2 elsewhere. The bucket must be **private**.
 * - `local`: a folder on this machine, for development. Never in production:
 *   Render's disk is wiped on every deploy.
 * - `none`: no storage — sending a file answers 503. What production gets when
 *   nothing is configured, rather than files that vanish on the next deploy.
 */
export type StorageDriver = 's3' | 'local' | 'none';

export interface StorageConfig {
  driver: StorageDriver;
  /** How long a URL to read a file stays valid: between a minute and an hour. */
  urlTtlSeconds: number;
  /** What one company may keep, in bytes — a free bucket holds 1 GB for everybody. */
  quotaBytes: number;
  local: {
    directory: string;
    /** Signs the URLs of the local driver, which the API serves itself. */
    signingSecret: string;
    /** This API's public address, for the URLs it signs. */
    publicUrl: string;
  };
  s3: {
    endpoint: string;
    region: string;
    bucket: string;
    accessKeyId: string;
    secretAccessKey: string;
  };
}

function driverFrom(env: NodeJS.ProcessEnv): StorageDriver {
  const asked = env.FILE_STORAGE_DRIVER;
  if (asked === 's3' || asked === 'local' || asked === 'none') {
    return asked;
  }
  return env.NODE_ENV === 'production' ? 'none' : 'local';
}

export function storageConfigFrom(env: NodeJS.ProcessEnv): StorageConfig {
  const driver = driverFrom(env);
  if (driver === 's3') {
    const missing = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].filter(
      (name) => !env[name],
    );
    if (missing.length > 0) {
      throw new Error(`FILE_STORAGE_DRIVER=s3 needs ${missing.join(', ')}`);
    }
  }
  if (driver === 'local' && env.NODE_ENV === 'production' && !env.FILE_URL_SECRET) {
    throw new Error('FILE_STORAGE_DRIVER=local in production needs its own FILE_URL_SECRET');
  }
  const ttl = Number(env.FILE_URL_TTL_SECONDS ?? 600);
  return {
    driver,
    urlTtlSeconds: Math.min(3600, Math.max(60, Number.isFinite(ttl) ? ttl : 600)),
    quotaBytes: Number(env.FILE_QUOTA_BYTES ?? 500 * 1024 * 1024),
    local: {
      directory: env.FILE_STORAGE_LOCAL_DIR ?? '.storage',
      signingSecret: env.FILE_URL_SECRET ?? env.JWT_ACCESS_SECRET ?? 'local-development-only',
      publicUrl: env.API_PUBLIC_URL ?? `http://localhost:${env.PORT ?? 8080}`,
    },
    s3: {
      endpoint: env.S3_ENDPOINT ?? '',
      region: env.S3_REGION ?? 'eu-north-1',
      bucket: env.S3_BUCKET ?? '',
      accessKeyId: env.S3_ACCESS_KEY_ID ?? '',
      secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? '',
    },
  };
}

export default registerAs('storage', (): StorageConfig => storageConfigFrom(process.env));
