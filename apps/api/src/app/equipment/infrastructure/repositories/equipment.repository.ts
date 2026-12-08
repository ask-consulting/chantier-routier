import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EquipmentCostInput, isPriced } from '@chantia/shared';
import { SearchParams, SearchResult } from '@shared/domain/search.types';
import { buildPrismaSearchQuery } from '@shared/infrastructure/repositories/prisma-search.helper';
import { getPrismaPagination } from '@shared/infrastructure/repositories/search-params';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { EquipmentAssignment } from '../../domain/entities/equipment-assignment.entity';
import { Equipment } from '../../domain/entities/equipment.entity';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { FleetNumberTakenException } from '../../domain/exceptions/equipment.exceptions';
import { EquipmentRepositoryPort } from '../../domain/ports/equipment-repository.port';
import { EquipmentMapper } from '../mappers/equipment.mapper';

/**
 * A machine saved with its assignments repriced: past Prisma's 5 s default,
 * given a machine booked many times over — and all or nothing either way.
 */
export const PRICE_TRANSACTION_MS = 20_000;

const day = (value: Date): string => value.toISOString().slice(0, 10);

type TenantTransaction = Parameters<Parameters<TenantPrismaClient['$transaction']>[0]>[0];

/**
 * A new machine is created. One read before (it carries the `updatedAt` it was
 * read at) is written only if its row is still as read: changed meanwhile by
 * someone else, it is refused rather than written over — nothing written.
 */
async function writeUnchanged(db: TenantPrismaClient | TenantTransaction, equipment: Equipment) {
  const data = EquipmentMapper.toPersistence(equipment);
  if (!equipment.updatedAt) {
    return db.equipment.create({ data });
  }
  const { count } = await db.equipment.updateMany({ where: { id: equipment.id, updatedAt: equipment.updatedAt }, data });
  if (count !== 1) {
    throw new StaleEditException('machine');
  }
  return db.equipment.findUniqueOrThrow({ where: { id: equipment.id } });
}

@Injectable()
export class EquipmentRepository implements EquipmentRepositoryPort {
  constructor(
    @Inject(TENANT_PRISMA)
    private readonly prisma: TenantPrismaClient,
  ) {}

  async search(params: SearchParams): Promise<SearchResult<Equipment>> {
    const { skip, take, page } = getPrismaPagination(params);
    // No tenant clause: the extension adds it. A fleet is read by name.
    const { where, orderBy } = buildPrismaSearchQuery(params, 'designation', {
      searchableFields: [
        'designation',
        'fleetNumber',
        'brand',
        'model',
        'serialNumber',
        'registrationNumber',
      ],
    });
    const notDeleted = { ...where, deletedAt: null };

    const [rows, total] = await Promise.all([
      this.prisma.equipment.findMany({ where: notDeleted, orderBy, skip, take }),
      this.prisma.equipment.count({ where: notDeleted }),
    ]);

    return {
      items: rows.map((row) => EquipmentMapper.toDomain(row)),
      total,
      page,
      limit: take ?? total,
    };
  }

  async findById(id: string): Promise<Equipment | null> {
    const row = await this.prisma.equipment.findUnique({ where: { id, deletedAt: null } });
    return row ? EquipmentMapper.toDomain(row) : null;
  }

  async save(equipment: Equipment): Promise<Equipment> {
    try {
      return EquipmentMapper.toDomain(await writeUnchanged(this.prisma, equipment));
    } catch (error) {
      throw this.fleetNumberConflict(error, equipment) ?? error;
    }
  }

  /** The only unique index besides the primary key is the fleet number. */
  private fleetNumberConflict(error: unknown, equipment: Equipment): FleetNumberTakenException | null {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && equipment.fleetNumber
      ? new FleetNumberTakenException(equipment.fleetNumber)
      : null;
  }

  async saveAndPriceAssignments(equipment: Equipment): Promise<Equipment> {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // The machine's row, locked until the end — NO KEY: an assignment
          // being created for it (a foreign key to it) is not held up. Raw
          // SQL escapes the tenant filter: the company is named here too.
          await tx.$queryRaw`SELECT 1 FROM "public"."equipment" WHERE "id" = ${equipment.id}::uuid AND "organization_id" = ${equipment.organizationId}::uuid FOR NO KEY UPDATE`;
          const saved = EquipmentMapper.toDomain(await writeUnchanged(tx, equipment));
          const current = saved.costInput;
          if (!isPriced(current)) {
            return saved;
          }
          // Only those still at no price: locked, and loaded bare — no
          // machine, no worksite, nothing but what the price needs.
          const agreed = await tx.equipmentAssignment.findMany({
            where: { equipmentId: equipment.id },
            select: { id: true, pricing: true },
          });
          const unpriced = agreed.filter((a) => !isPriced(a.pricing as unknown as EquipmentCostInput)).map((a) => a.id);
          if (unpriced.length === 0) {
            return saved;
          }
          await tx.$queryRaw`SELECT 1 FROM "public"."equipment_assignments" WHERE "id" = ANY(${unpriced}::uuid[]) AND "organization_id" = ${equipment.organizationId}::uuid FOR UPDATE`;
          const locked = await tx.equipmentAssignment.findMany({
            where: { id: { in: unpriced } },
            select: { id: true, pricing: true, startDate: true, endDate: true },
          });
          for (const assignment of locked) {
            const priced = EquipmentAssignment.priceAgreedFor(
              assignment.pricing as unknown as EquipmentCostInput,
              current,
              { startDate: day(assignment.startDate), endDate: day(assignment.endDate) },
            );
            if (priced) {
              await tx.equipmentAssignment.update({
                where: { id: assignment.id },
                data: { pricing: priced.pricing as unknown as Prisma.InputJsonObject, cost: priced.cost },
              });
            }
          }
          return saved;
        },
        { timeout: PRICE_TRANSACTION_MS },
      );
    } catch (error) {
      throw this.fleetNumberConflict(error, equipment) ?? error;
    }
  }
}
