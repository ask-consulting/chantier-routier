import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { contractualEndDateOf, IWorksiteContract, IWorksiteContractSource, WORKSITE_CONTRACT_FIELDS, WorksiteContractFactField } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { WorksiteContractFacts, WorksiteContractPort, WorksiteContractWrite } from '../domain/worksite-contract.port';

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
  sources: { select: { field: true, fileId: true, page: true } },
} as const;

const FACT_FIELDS: readonly WorksiteContractFactField[] = WORKSITE_CONTRACT_FIELDS.filter((field): field is WorksiteContractFactField => field !== 'amountExclTax');

type FactsRow = {
  worksiteId: string;
  orderToStartDate: Date | null;
  durationDays: number | null;
  updatedAt: Date;
  sources: { field: string; fileId: string; page: number }[];
} & Omit<IWorksiteContract, 'worksiteId' | 'orderToStartDate' | 'durationDays' | 'contractualEndDate' | 'sources' | 'updatedAt'>;

const day = (date: Date | null): string | null => (date === null ? null : date.toISOString().slice(0, 10));

function toFacts(row: FactsRow): IWorksiteContract {
  const orderToStartDate = day(row.orderToStartDate);
  const sources: Partial<Record<WorksiteContractFactField, IWorksiteContractSource>> = {};
  for (const source of row.sources) {
    if ((FACT_FIELDS as readonly string[]).includes(source.field)) {
      sources[source.field as WorksiteContractFactField] = { fileId: source.fileId, page: source.page };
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
    return this.prisma.$transaction(async (tx) => {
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
      const data = { ...facts, orderToStartDate: facts.orderToStartDate === null ? null : new Date(`${facts.orderToStartDate}T00:00:00Z`), updatedById: userId, updatedAt: new Date() };
      if (!held) {
        // Sent as a change of a sheet that is gone, or never was: not a creation.
        if (expectedUpdatedAt !== undefined) {
          return { outcome: 'stale' };
        }
        const created = await tx.worksiteContract.create({ data: { worksiteId, organizationId, ...data }, select: FACTS });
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
    });
  }
}
