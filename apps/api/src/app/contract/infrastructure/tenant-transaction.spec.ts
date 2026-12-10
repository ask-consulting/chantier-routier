import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from './contract.repository';

/**
 * The writes that take a transaction given (`writeContractItems`, the sheet's)
 * take only the tenant client's: one of the plain client, which reads across
 * companies, does not compile. Checked by `pnpm typecheck`, which reads specs.
 */
describe('a transaction given to the schedule’s writes', () => {
  it('is the tenant client’s, never the plain client’s', () => {
    const plain = (tx: Parameters<Parameters<PrismaClient['$transaction']>[0]>[0]) => {
      // @ts-expect-error — the plain client's transaction is not a tenant one.
      const given: TenantTransaction = tx;
      return given;
    };
    expect(typeof plain).toBe('function');
  });
});
