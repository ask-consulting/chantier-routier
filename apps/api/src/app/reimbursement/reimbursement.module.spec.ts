import { Global, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_DIRECTORY } from '@shared/accounts/account-directory.port';
import { ACCOUNT_WORKERS } from '@shared/accounts/account-workers.port';
import { PrismaModule } from '@shared/prisma/prisma.module';
import { PrismaService } from '@shared/prisma/prisma.service';
import { TENANT_PRISMA } from '@shared/prisma/tenant-prisma.client';
import { REIMBURSEMENT_PORT } from './domain/reimbursement.port';
import { ReimbursementModule } from './reimbursement.module';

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
    { provide: ACCOUNT_WORKERS, useValue: {} },
  ],
  exports: [ACCOUNT_DIRECTORY, ACCOUNT_WORKERS],
})
class StandInAccountsModule {}

describe('the reimbursement module, as the app builds it', () => {
  it('starts, and gives its repository the tenant-filtered client', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [StandInAccountsModule, ReimbursementModule] })
      .overrideModule(PrismaModule)
      .useModule(StandInPrismaModule)
      .compile();
    const repository = moduleRef.get<{ prisma: unknown }>(REIMBURSEMENT_PORT);
    expect(repository.prisma).toBe(filtered);
    await moduleRef.close();
  });
});
