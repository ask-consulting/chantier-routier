import { Inject, Injectable } from '@nestjs/common';
import { contractualEndDateOf, IWorksiteContract, IWorksiteContractSource, WorksiteContractFactField } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { WorksiteContractPort } from '../domain/worksite-contract.port';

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

const FACT_FIELDS = [
  'label',
  'tenderNumber',
  'lot',
  'durationDays',
  'orderToStartDate',
  'vatPermille',
  'retentionPermille',
  'performanceBondPermille',
  'penaltyPerDayDivisor',
  'penaltyCapPermille',
  'warrantyMonths',
  'priceRevision',
] as const satisfies readonly WorksiteContractFactField[];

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
}
