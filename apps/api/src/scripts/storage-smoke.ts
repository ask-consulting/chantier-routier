import { storageConfigFrom } from '../config/storage.config';
import { isOrganizationId, storageSmoke, type ReadUrl } from '../app/files/application/storage-smoke';
import { S3BlobStore } from '../app/files/infrastructure/blob-stores';

/**
 * Checks the S3 bucket with this shell's variables (`FILE_STORAGE_DRIVER=s3`,
 * `S3_*`): writes, reads, signs then deletes one object under
 * `org/<organization>/smoke/`. Prints OK or a code by step — never a key, a
 * URL nor a message. No database, no key in the repository. Each request
 * gives up after 15 s, so a stuck call never leaves the object behind.
 *
 *   pnpm --filter @chantia/api storage:smoke -- --org <organization uuid>   # either case
 */
const readUrl: ReadUrl = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
  return response.status === 200 ? Buffer.from(await response.arrayBuffer()) : null;
};

async function main(): Promise<void> {
  const at = process.argv.indexOf('--org');
  const organizationId = (at === -1 ? '' : (process.argv[at + 1] ?? '')).toLowerCase();
  if (!isOrganizationId(organizationId)) {
    console.error('KO args: --org <organization uuid>');
    process.exitCode = 1;
    return;
  }
  const config = storageConfigFrom(process.env);
  if (config.driver !== 's3') {
    console.error('KO config: FILE_STORAGE_DRIVER is not s3');
    process.exitCode = 1;
    return;
  }
  const results = await storageSmoke(new S3BlobStore(config.s3, { requestTimeoutMs: 15_000 }), organizationId, readUrl);
  for (const { step, ok, code } of results) {
    console.log(ok ? `OK ${step}` : `KO ${step}: ${code}`);
  }
  process.exitCode = results.length === 5 && results.every(({ ok }) => ok) ? 0 : 1;
}

main().catch((error: unknown) => {
  console.error(`KO: ${error instanceof Error ? error.name : 'unknown'}`);
  process.exit(1);
});
