import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_DIRECTORY } from '@shared/accounts/account-directory.port';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { PrismaService } from '@shared/prisma/prisma.service';
import { TENANT_PRISMA } from '@shared/prisma/tenant-prisma.client';
import { COMPLETION_PORT } from './domain/completion.port';
import { ProgressModule } from './progress.module';

/** The tenant-filtered client, and the raw one apart: the repository must be given the first. */
const filtered = { name: 'tenant-filtered' };
const raw = { name: 'raw' };

@Global()
@Module({
  providers: [
    { provide: TENANT_PRISMA, useValue: filtered },
    { provide: PrismaService, useValue: raw },
  ],
  exports: [TENANT_PRISMA, PrismaService],
})
class StandInPrismaModule {}

@Global()
@Module({
  providers: [
    { provide: ACCOUNT_DIRECTORY, useValue: {} },
  ],
  exports: [ACCOUNT_DIRECTORY],
})
class StandInAccountsModule {}

describe('the progress module, as the app builds it', () => {
  it('starts, and gives its repository the tenant-filtered client', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [StandInAccountsModule, ProgressModule] })
      .overrideModule(PrismaModule)
      .useModule(StandInPrismaModule)
      .compile();
    const repository = moduleRef.get<{ prisma: unknown }>(COMPLETION_PORT);
    expect(repository.prisma).toBe(filtered);
    await moduleRef.close();
  });
});
