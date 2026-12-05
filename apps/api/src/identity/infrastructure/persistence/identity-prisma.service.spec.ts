import { describe, expect, it, vi } from 'vitest';
import { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { TenantContext } from '@shared/tenant/tenant-context';
import { IdentityPrismaService } from './identity-prisma.service';

/** A person's accounts are read in every company: raw SQL, which the tenant filter does not narrow. */
describe('IdentityPrismaService.allAccountIdsOf', () => {
  const sqlOf = (call: unknown[]) => (call[0] as TemplateStringsArray).join('?');

  it('asks for the ids of every account of the person — no company in the query, nothing but ids out', async () => {
    const $queryRaw = vi.fn(async () => [{ id: 'u' }, { id: 'at-another-company' }]);
    const service = new IdentityPrismaService({ $queryRaw } as unknown as TenantPrismaClient, new TenantContext());

    await expect(service.allAccountIdsOf('p')).resolves.toEqual(['u', 'at-another-company']);

    const call = $queryRaw.mock.calls[0] as unknown[];
    expect(sqlOf(call)).toContain('"person_id" = ?');
    expect(sqlOf(call)).toMatch(/^SELECT "id"::text AS "id" FROM "identity"\."app_users"/);
    expect(sqlOf(call)).not.toContain('organization_id');
    expect(call.slice(1)).toEqual(['p']);
  });

  it('reads on the transaction it is given', async () => {
    const outside = vi.fn();
    const tx = { $queryRaw: vi.fn(async () => []) };
    const service = new IdentityPrismaService({ $queryRaw: outside } as unknown as TenantPrismaClient, new TenantContext());

    await expect(service.allAccountIdsOf('p', tx as never)).resolves.toEqual([]);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(outside).not.toHaveBeenCalled();
  });
});

describe('IdentityPrismaService.lockPerson', () => {
  it('takes the person’s row on the transaction given — by id, FOR UPDATE', async () => {
    const tx = { $queryRaw: vi.fn(async () => []) };
    const service = new IdentityPrismaService({} as unknown as TenantPrismaClient, new TenantContext());

    await service.lockPerson('p', tx as never);

    const call = tx.$queryRaw.mock.calls[0] as unknown[];
    expect((call[0] as TemplateStringsArray).join('?')).toBe('SELECT 1 FROM "identity"."people" WHERE "id" = ?::uuid FOR UPDATE');
    expect(call.slice(1)).toEqual(['p']);
  });
});

describe('IdentityPrismaService.touchAccountUse', () => {
  it('writes last_used_at alone, in raw SQL that names the company — no updated_at, so no new version', async () => {
    const $executeRaw = vi.fn(async () => 1);
    const service = new IdentityPrismaService({ $executeRaw } as unknown as TenantPrismaClient, new TenantContext());
    const at = new Date('2026-12-05T10:00:00Z');

    await expect(service.touchAccountUse({ id: 'u', organizationId: 'org' }, at, { usableOnly: true })).resolves.toBe(1);

    const [sql, ...args] = $executeRaw.mock.calls[0] as unknown as [TemplateStringsArray, ...unknown[]];
    const text = sql.join('?');
    expect(text).toContain('SET "last_used_at" = ?');
    expect(text).not.toContain('updated_at');
    expect(text).toContain('"organization_id" = ?::uuid AND "active" AND "joined_at" IS NOT NULL');
    expect(args).toEqual([at, 'u', 'org']);
  });
});
