import { EquipmentCostInput, isPriced, PayMode } from '@chantia/shared';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { COUNTED_EXPENSES, subcontractCosts } from '@shared/infrastructure/subcontract-costs/subcontract-costs';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { getPrismaPagination } from '@shared/infrastructure/repositories/search-params';
import { buildPrismaSearchQuery } from '@shared/infrastructure/repositories/prisma-search.helper';
import { Worksite } from '../../domain/entities/worksite.entity';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { WorksiteCodeTakenException } from '../../domain/exceptions/worksite.exceptions';
import {
  WorksiteCostInputs,
  WorksiteRepositoryPort,
} from '../../domain/ports/worksite-repository.port';
import { WorksiteMapper } from '../mappers/worksite.mapper';

/**
 * The client's name travels with every worksite read. Through a relation
 * include, which the tenant extension does not filter — safe here because
 * `worksites.client_id` is only ever written after `isAssignableClient`.
 */
const WITH_CLIENT = { client: { select: { id: true, displayName: true } } };

@Injectable()
export class WorksiteRepository implements WorksiteRepositoryPort {
  constructor(
    @Inject(TENANT_PRISMA)
    private readonly prisma: TenantPrismaClient,
  ) {}

  async search(params: SearchParams, visible: 'all' | string[] = 'all'): Promise<SearchResult<Worksite>> {
    const { skip, take, page } = getPrismaPagination(params);
    // No tenant clause here: the extension adds it to both queries below.
    const { where, orderBy } = buildPrismaSearchQuery(params, 'createdAt', {
      searchableFields: ['name', 'code'],
    });
    // The client is a relation now, so the generic helper cannot reach its
    // name: added to the same OR by hand, and sorted through the relation.
    const search = params.filters?.search;
    if (typeof search === 'string' && search !== '') {
      where.OR = [
        ...((where.OR as unknown[]) ?? []),
        { client: { displayName: { contains: search, mode: 'insensitive' } } },
      ];
    }
    const order =
      params.sort?.field === 'client' ? [{ client: { displayName: params.sort.order } }, { id: 'asc' as const }] : orderBy;
    // Not optional: a soft-deleted worksite exists only to keep its hours and
    // receipts, and must never surface in a listing.
    const notDeleted = {
      ...where,
      deletedAt: null,
      ...(visible === 'all' ? {} : { id: { in: visible } }),
    };

    const [rows, total] = await Promise.all([
      this.prisma.worksite.findMany({
        where: notDeleted,
        orderBy: order,
        skip,
        take,
        include: WITH_CLIENT,
      }),
      this.prisma.worksite.count({ where: notDeleted }),
    ]);

    return {
      items: rows.map((row) => WorksiteMapper.toDomain(row)),
      total,
      page,
      limit: take ?? total,
    };
  }

  async findById(id: string): Promise<Worksite | null> {
    // The same rule `search` follows: nobody reaches by id a worksite they
    // would never see in a list.
    const row = await this.prisma.worksite.findUnique({
      where: { id, deletedAt: null },
      include: WITH_CLIENT,
    });
    return row ? WorksiteMapper.toDomain(row) : null;
  }

  async save(worksite: Worksite): Promise<Worksite> {
    const data = WorksiteMapper.toPersistence(worksite);
    try {
      // A new worksite is created. One read before (it carries the
      // `updatedAt` it was read at) is written only if its row is still as
      // read: changed meanwhile by someone else, refused, nothing written.
      if (!worksite.updatedAt) {
        return WorksiteMapper.toDomain(await this.prisma.worksite.create({ data, include: WITH_CLIENT }));
      }
      const { count } = await this.prisma.worksite.updateMany({
        where: { id: worksite.id, updatedAt: worksite.updatedAt },
        data,
      });
      if (count !== 1) {
        throw new StaleEditException('worksite');
      }
      const row = await this.prisma.worksite.findUniqueOrThrow({ where: { id: worksite.id }, include: WITH_CLIENT });
      return WorksiteMapper.toDomain(row);
    } catch (error) {
      // The only unique index on the table besides the primary key is
      // `(organization_id, code)` — so a P2002 here always means the code.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new WorksiteCodeTakenException(worksite.code);
      }
      throw error;
    }
  }

  async isAssignableClient(clientId: string): Promise<boolean> {
    // Through the tenant-filtered client: another organization's id is not
    // found, exactly like a nonexistent one.
    const count = await this.prisma.client.count({ where: { id: clientId, deletedAt: null } });
    return count > 0;
  }

  async findCostInputs(worksiteId: string): Promise<WorksiteCostInputs> {
    const [timesheetRows, expenseRows, assignmentRows, deliveryRows, subcontracts] = await Promise.all([
      // The rate frozen on each day when it was recorded — never the worker's
      // rate of today, which would revalue every past hour after a raise.
      this.prisma.timesheet.findMany({
        where: { worksiteId },
        select: { present: true, hoursWorked: true, payMode: true, rate: true },
      }),
      // A cancelled expense stays, with its reason, but costs nothing.
      this.prisma.expense.findMany({
        where: { worksiteId, ...COUNTED_EXPENSES },
        select: { amount: true },
      }),
      // Tenant-scoped by the assignments' own organization. Each carries the
      // cost agreed when it was made — summed, never recomputed at today's
      // rates.
      this.prisma.equipmentAssignment.findMany({
        where: { worksiteId },
        select: { cost: true, pricing: true },
      }),
      // What was received, at the price of the order — never what was only
      // ordered. A cancelled order has no delivery; a closed one counts what came.
      this.prisma.deliveryLine.findMany({
        where: { delivery: { worksiteId } },
        select: { quantity: true, orderLine: { select: { unitPrice: true } } },
      }),
      subcontractCosts(this.prisma, [worksiteId]),
    ]);

    return {
      timesheets: timesheetRows.map((t) => ({
        present: t.present,
        hours: t.hoursWorked.toNumber(),
        payMode: t.payMode as PayMode | null,
        rate: t.rate === null ? null : Number(t.rate),
      })),
      expenses: expenseRows.map((e) => ({ amount: Number(e.amount) })),
      subcontracts: subcontracts.map(({ certified }) => ({ certified })),
      equipment: assignmentRows.map((a) => ({
        cost: Number(a.cost),
        priced: isPriced(a.pricing as unknown as EquipmentCostInput),
      })),
      purchases: deliveryRows.map((line) => ({ quantity: line.quantity.toNumber(), unitPrice: Number(line.orderLine.unitPrice) })),
    };
  }
}
