import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { contractualEndDateOf, daoSourceUnitOf, IWorksiteContract, IWorksiteContractAmounts, IWorksiteContractSource, WORKSITE_CONTRACT_FIELDS, WorksiteContractFactField, worksiteContractAmountsOf } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import type { TenantTransaction } from './contract.repository';
import { WorksiteContractAmountWrite, WorksiteContractFacts, WorksiteContractPort, WorksiteContractWrite } from '../domain/worksite-contract.port';

/** The facts' columns: never the amount, behind `budget:read`. */
const FACTS = {
  worksiteId: true,
  label: true,
  tenderNumber: true,
  lot: true,
  durationDays: true,
  orderToStartDate: true,
  vatPermille: true,
  retentionPermille: true,
  performanceBondPermille: true,
  penaltyPerDayDivisor: true,
  penaltyCapPermille: true,
  warrantyMonths: true,
  priceRevision: true,
  updatedAt: true,
  sources: { select: { field: true, fileId: true, page: true, file: { select: { contentType: true } } } },
} as const;

const FACT_FIELDS: readonly WorksiteContractFactField[] = WORKSITE_CONTRACT_FIELDS.filter((field): field is WorksiteContractFactField => field !== 'amountExclTax');

type FactsRow = {
  worksiteId: string;
  orderToStartDate: Date | null;
  durationDays: number | null;
  updatedAt: Date;
  sources: { field: string; fileId: string; page: number; file: { contentType: string } }[];
} & Omit<IWorksiteContract, 'worksiteId' | 'orderToStartDate' | 'durationDays' | 'contractualEndDate' | 'sources' | 'updatedAt'>;

/** A source as the sheet answers it, its unit by its file's type (`daoSourceUnitOf`): null — not shown — where a page means nothing. */
function sourceOf(source: { fileId: string; page: number; file: { contentType: string } }): IWorksiteContractSource | null {
  const unit = daoSourceUnitOf(source.file.contentType);
  return unit === null ? null : { fileId: source.fileId, page: source.page, unit };
}

const day = (date: Date | null): string | null => (date === null ? null : date.toISOString().slice(0, 10));

function toAmounts(row: {
  amountExclTax: bigint | null;
  vatPermille: number | null;
  retentionPermille: number | null;
  performanceBondPermille: number | null;
  penaltyPerDayDivisor: number | null;
  penaltyCapPermille: number | null;
  amountUpdatedAt: Date;
  sources: { fileId: string; page: number; file: { contentType: string } }[];
}): IWorksiteContractAmounts {
  const [source] = row.sources;
  return {
    ...worksiteContractAmountsOf(row.amountExclTax === null ? null : Number(row.amountExclTax), row),
    source: source ? sourceOf(source) : null,
    updatedAt: row.amountUpdatedAt.toISOString(),
  };
}

function toFacts(row: FactsRow): IWorksiteContract {
  const orderToStartDate = day(row.orderToStartDate);
  const sources: Partial<Record<WorksiteContractFactField, IWorksiteContractSource>> = {};
  for (const source of row.sources) {
    if ((FACT_FIELDS as readonly string[]).includes(source.field)) {
      const shown = sourceOf(source);
      if (shown) {
        sources[source.field as WorksiteContractFactField] = shown;
      }
    }
  }
  return {
    worksiteId: row.worksiteId,
    label: row.label,
    tenderNumber: row.tenderNumber,
    lot: row.lot,
    durationDays: row.durationDays,
    orderToStartDate,
    contractualEndDate: contractualEndDateOf(orderToStartDate, row.durationDays),
    vatPermille: row.vatPermille,
    retentionPermille: row.retentionPermille,
    performanceBondPermille: row.performanceBondPermille,
    penaltyPerDayDivisor: row.penaltyPerDayDivisor,
    penaltyCapPermille: row.penaltyCapPermille,
    warrantyMonths: row.warrantyMonths,
    priceRevision: row.priceRevision,
    sources,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * The facts' columns, named one by one: never an object spread as it came,
 * whose keys would reach the row — the amount, the company, the worksite.
 */
function columnsOf(facts: WorksiteContractFacts) {
  return {
    label: facts.label,
    tenderNumber: facts.tenderNumber,
    lot: facts.lot,
    durationDays: facts.durationDays,
    orderToStartDate: facts.orderToStartDate === null ? null : new Date(`${facts.orderToStartDate}T00:00:00Z`),
    vatPermille: facts.vatPermille,
    retentionPermille: facts.retentionPermille,
    performanceBondPermille: facts.performanceBondPermille,
    penaltyPerDayDivisor: facts.penaltyPerDayDivisor,
    penaltyCapPermille: facts.penaltyCapPermille,
    warrantyMonths: facts.warrantyMonths,
    priceRevision: facts.priceRevision,
  } satisfies Record<WorksiteContractFactField, unknown>;
}

/** What the amounts are worked out from, under `budget:read` only. */
const AMOUNTS = {
  amountExclTax: true,
  vatPermille: true,
  retentionPermille: true,
  performanceBondPermille: true,
  penaltyPerDayDivisor: true,
  penaltyCapPermille: true,
  amountUpdatedAt: true,
  sources: { where: { field: 'amountExclTax' }, select: { fileId: true, page: true, file: { select: { contentType: true } } } },
} as const;

/** The sheet's amount, in the transaction given: `PUT …/contract/amount` and a tender file's validation (docs/29) write it by this one code. */
export async function writeContractAmount(tx: TenantTransaction, organizationId: string, worksiteId: string, amountExclTax: number | null, expectedUpdatedAt: string): Promise<WorksiteContractAmountWrite> {
    // The worksite first, shared, then the sheet: the order of the facts' write.
    const [site] = await tx.$queryRaw<{ status: string }[]>`SELECT "status"::text AS "status" FROM "public"."worksites" WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid AND "deleted_at" IS NULL FOR SHARE`;
    if (!site) {
      return { outcome: 'unknown' };
    }
    if (site.status === 'completed') {
      return { outcome: 'completed' };
    }
    const [held] = await tx.$queryRaw<{ amountUpdatedAt: Date; amountExclTax: bigint | null }[]>`SELECT "amount_updated_at" AS "amountUpdatedAt", "amount_excl_tax" AS "amountExclTax" FROM "public"."worksite_contracts" WHERE "worksite_id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
    if (!held) {
      return { outcome: 'none' };
    }
    if (held.amountUpdatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      return { outcome: 'stale' };
    }
    // Changed by hand, it no longer comes from the tender file.
    if ((held.amountExclTax === null ? null : Number(held.amountExclTax)) !== amountExclTax) {
      await tx.worksiteContractSource.deleteMany({ where: { worksiteId, field: 'amountExclTax' } });
    }
    // The amount's date alone: the facts' `updated_at` never moves here, so that
    // a reader without `budget:read` never sees that the amount changed.
    const written = await tx.worksiteContract.update({
      where: { worksiteId },
      data: { amountExclTax: amountExclTax === null ? null : BigInt(amountExclTax), amountUpdatedAt: new Date() },
      select: AMOUNTS,
    });
    return { outcome: 'written', amounts: toAmounts(written) };
}

/** The sheet's facts, in the transaction given: `PUT …/contract` and a tender file's validation (docs/29) write them by this one code. */
export async function writeContractFacts(
  tx: TenantTransaction,
  organizationId: string,
  userId: string,
  worksiteId: string,
  facts: WorksiteContractFacts,
  expectedUpdatedAt: string | undefined,
): Promise<WorksiteContractWrite> {
    // The worksite first, shared, as every write of the schedule: a closure waits, or is seen. Raw SQL names the company.
    const [site] = await tx.$queryRaw<{ status: string }[]>`SELECT "status"::text AS "status" FROM "public"."worksites" WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid AND "deleted_at" IS NULL FOR SHARE`;
    if (!site) {
      return { outcome: 'unknown' };
    }
    if (site.status === 'completed') {
      return { outcome: 'completed' };
    }
    // Then the sheet: two writes of it wait on each other, and the second reads the first's.
    const [held] = await tx.$queryRaw<{ updatedAt: Date }[]>`SELECT "updated_at" AS "updatedAt" FROM "public"."worksite_contracts" WHERE "worksite_id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
    // The facts' date, set here: the amount's is its own write's, never moved by this one.
    const data = { ...columnsOf(facts), updatedById: userId, updatedAt: new Date() };
    if (!held) {
      // Sent as a change of a sheet that is gone, or never was: not a creation.
      if (expectedUpdatedAt !== undefined) {
        return { outcome: 'stale' };
      }
      const created = await tx.worksiteContract.create({ data: { ...data, worksiteId, organizationId }, select: FACTS });
      return { outcome: 'created', contract: toFacts(created) };
    }
    // Two people creating it at once: the second is told, never written over the first.
    if (expectedUpdatedAt === undefined || held.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      return { outcome: 'stale' };
    }
    const before = await tx.worksiteContract.findUniqueOrThrow({ where: { worksiteId }, select: FACTS });
    const changed = FACT_FIELDS.filter((field) => {
      const was = field === 'orderToStartDate' ? day(before.orderToStartDate) : before[field];
      return was !== facts[field];
    });
    // A field changed by hand no longer comes from the tender file.
    if (changed.length > 0) {
      await tx.worksiteContractSource.deleteMany({ where: { worksiteId, field: { in: [...changed] } } });
    }
    const replaced = await tx.worksiteContract.update({ where: { worksiteId }, data, select: FACTS });
    return { outcome: 'replaced', contract: toFacts(replaced) };
}

@Injectable()
export class WorksiteContractRepository implements WorksiteContractPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async facts(worksiteId: string): Promise<IWorksiteContract | null | undefined> {
    const site = await this.prisma.worksite.findFirst({ where: { id: worksiteId, deletedAt: null }, select: { contract: { select: FACTS } } });
    if (!site) {
      return undefined;
    }
    return site.contract ? toFacts(site.contract) : null;
  }

  async amounts(worksiteId: string): Promise<IWorksiteContractAmounts | null | undefined> {
    const site = await this.prisma.worksite.findFirst({ where: { id: worksiteId, deletedAt: null }, select: { contract: { select: AMOUNTS } } });
    if (!site) {
      return undefined;
    }
    return site.contract ? toAmounts(site.contract) : null;
  }

  putAmount(organizationId: string, userId: string, worksiteId: string, amountExclTax: number | null, expectedUpdatedAt: string): Promise<WorksiteContractAmountWrite> {
    return this.prisma.$transaction((tx) => writeContractAmount(tx, organizationId, worksiteId, amountExclTax, expectedUpdatedAt));
  }

  async putFacts(organizationId: string, userId: string, worksiteId: string, facts: WorksiteContractFacts, expectedUpdatedAt: string | undefined): Promise<WorksiteContractWrite> {
    try {
      return await this.write(organizationId, userId, worksiteId, facts, expectedUpdatedAt);
    } catch (error) {
      // Created meanwhile by someone else, whose row this one waited on: theirs stands.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { outcome: 'stale' };
      }
      throw error;
    }
  }

  private write(organizationId: string, userId: string, worksiteId: string, facts: WorksiteContractFacts, expectedUpdatedAt: string | undefined): Promise<WorksiteContractWrite> {
    return this.prisma.$transaction((tx) => writeContractFacts(tx, organizationId, userId, worksiteId, facts, expectedUpdatedAt));
  }
}
