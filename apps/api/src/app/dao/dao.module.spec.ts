import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_DIRECTORY } from '@shared/accounts/account-directory.port';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { PrismaService } from '@shared/prisma/prisma.service';
import { TENANT_PRISMA } from '@shared/prisma/tenant-prisma.client';
import { TenantContext } from '@shared/tenant';
import { BLOB_STORE, FILE_STORE } from '../files/domain/file.ports';
import { DaoReadingService } from './application/dao-reading.service';
import { DAO_IMPORT_PORT, DAO_IMPORT_QUEUE } from './domain/dao-import.port';
import { DaoModule } from './dao.module';

/** The tenant-filtered client, and the raw one apart: the drafts get the first, the line alone the second. */
const filtered = { name: 'tenant-filtered' };
const raw = { name: 'raw' };

@Global()
@Module({
  providers: [
    { provide: TENANT_PRISMA, useValue: filtered },
    { provide: PrismaService, useValue: raw },
    { provide: BLOB_STORE, useValue: {} },
    { provide: FILE_STORE, useValue: {} },
    { provide: ConfigService, useValue: { getOrThrow: () => ({ quotaBytes: 1 }), get: () => undefined } },
    { provide: ACCOUNT_DIRECTORY, useValue: {} },
    TenantContext,
  ],
  exports: [TENANT_PRISMA, PrismaService, BLOB_STORE, FILE_STORE, ConfigService, ACCOUNT_DIRECTORY, TenantContext],
})
class StandInModule {}

describe('the tender files module, as the app builds it', () => {
  it('starts: the drafts on the tenant-filtered client, the line on the raw one, the reading wired', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [StandInModule, DaoModule] })
      .overrideModule(PrismaModule)
      .useModule(StandInModule)
      .compile();
    expect(moduleRef.get<{ prisma: unknown }>(DAO_IMPORT_PORT).prisma).toBe(filtered);
    expect(moduleRef.get<{ prisma: unknown }>(DAO_IMPORT_QUEUE).prisma).toBe(raw);
    expect(moduleRef.get(DaoReadingService)).toBeInstanceOf(DaoReadingService);
    await moduleRef.close();
  });
});
