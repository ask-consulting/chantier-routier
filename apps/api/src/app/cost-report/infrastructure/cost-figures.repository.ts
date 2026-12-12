import { Inject, Injectable } from '@nestjs/common';
import { IFigureGaps, IWorksiteTask, MaterialUnit, NeededMaterial, ReceivedMaterial, Translations } from '@chantia/shared';
import { COUNTED_EXPENSES } from '@shared/infrastructure/subcontract-costs/subcontract-costs';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { WorksitePlanRepository } from '../../planning/infrastructure/repositories/worksite-plan.repository';
import { CostFiguresPort } from '../domain/cost-figures.port';

const NAMED = {
  catalogMaterialId: true,
  materialId: true,
  catalogMaterial: { select: { unit: true, translations: { select: { locale: true, label: true } } } },
  material: { select: { unit: true, label: true } },
} as const;

type Named = {
  catalogMaterialId: string | null;
  materialId: string | null;
  catalogMaterial: { unit: string; translations: { locale: string; label: string }[] } | null;
  material: { unit: string; label: string } | null;
};

/** A material as a purchase order names it: the catalog's labels, or the company's own label. */
function named(row: Named): { materialId: string; labels: Translations; label: string | null } {
  return {
    materialId: (row.catalogMaterialId ?? row.materialId)!,
    labels: Object.fromEntries((row.catalogMaterial?.translations ?? []).map((t) => [t.locale, t.label])),
    label: row.material?.label ?? null,
  };
}

@Injectable()
export class CostFiguresRepository implements CostFiguresPort {
  private readonly plan: WorksitePlanRepository;

  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {
    // The tree as the planning screens read it.
    this.plan = new WorksitePlanRepository(prisma);
  }

  planTree(worksiteId: string): Promise<IWorksiteTask[]> {
    return this.plan.findTree(worksiteId);
  }

  planTrees(worksiteIds: readonly string[]): Promise<Map<string, IWorksiteTask[]>> {
    return this.plan.findTrees(worksiteIds);
  }

  async received(worksiteId: string): Promise<ReceivedMaterial[]> {
    const rows = await this.prisma.deliveryLine.findMany({
      where: { delivery: { worksiteId } },
      select: { quantity: true, orderLine: { select: { unit: true, ...NAMED } } },
    });
    return rows.map((row) => ({ ...named(row.orderLine), unit: row.orderLine.unit as MaterialUnit, quantity: row.quantity.toNumber() }));
  }

  async needed(worksiteId: string): Promise<NeededMaterial[]> {
    const rows = await this.prisma.taskMaterial.findMany({ where: { task: { worksiteId } }, select: { quantity: true, ...NAMED } });
    return rows.map((row) => ({
      ...named(row),
      unit: (row.catalogMaterial?.unit ?? row.material?.unit) as MaterialUnit,
      quantity: row.quantity.toNumber(),
    }));
  }

  async gaps(worksiteId: string): Promise<IFigureGaps> {
    const [unvalidated, unassignedDays, unassignedExpenses] = await Promise.all([
      // Dates, not lines: a date of twelve workers left unvalidated is one date to validate.
      this.prisma.timesheet.findMany({ where: { worksiteId, validatedAt: null }, distinct: ['date'], select: { date: true } }),
      // A day worked on no task: its cost goes to the « unassigned » line.
      this.prisma.timesheet.count({ where: { worksiteId, present: true, taskId: null } }),
      this.prisma.expense.count({ where: { worksiteId, ...COUNTED_EXPENSES, taskId: null } }),
    ]);
    return { unvalidatedDays: unvalidated.length, unassignedDays, unassignedExpenses };
  }
}
