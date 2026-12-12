import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  IPurchaseOrder,
  lineReceipt,
  MaterialUnit,
  orderReceipt,
  PurchaseOrderStatus,
  purchaseOrderReference,
  purchaseOrderTotal,
} from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { MaterialRef, NewPurchaseOrder } from '../domain/purchase-order';
import { IssuedOrder, PurchaseOrderPort } from '../domain/purchase-order.port';

const FULL = {
  supplier: { select: { name: true } },
  lines: {
    orderBy: { position: 'asc' as const },
    include: {
      catalogMaterial: { select: { translations: { select: { locale: true, label: true } } } },
      material: { select: { label: true } },
      deliveryLines: { select: { quantity: true } },
    },
  },
} as const;

type Row = Prisma.PurchaseOrderGetPayload<{ include: typeof FULL }>;

const day = (value: Date): string => value.toISOString().slice(0, 10);

export function toPurchaseOrder(row: Row): IPurchaseOrder {
  const lines = row.lines.map((line) => ({
    id: line.id,
    materialId: (line.catalogMaterialId ?? line.materialId) as string,
    labels: line.catalogMaterial
      ? Object.fromEntries(line.catalogMaterial.translations.map((t) => [t.locale, t.label]))
      : {},
    label: line.material?.label ?? null,
    unit: line.unit as MaterialUnit,
    quantity: line.quantity.toNumber(),
    unitPrice: Number(line.unitPrice),
    lineTotal: Number(line.lineTotal),
    receipt: lineReceipt(
      line.quantity.toNumber(),
      line.deliveryLines.map((delivered) => delivered.quantity.toNumber()),
    ),
  }));
  return {
    id: row.id,
    worksiteId: row.worksiteId,
    supplierId: row.supplierId,
    supplierName: row.supplier.name,
    reference: purchaseOrderReference(row.year, row.number),
    status: row.status as PurchaseOrderStatus,
    orderedOn: day(row.orderedOn),
    expectedOn: row.expectedOn ? day(row.expectedOn) : null,
    notes: row.notes,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    cancelReason: row.cancelReason,
    closedAt: row.closedAt?.toISOString() ?? null,
    closeReason: row.closeReason,
    lines,
    total: purchaseOrderTotal(lines),
    receiptStatus: orderReceipt(lines.map((line) => line.receipt)),
    createdAt: row.createdAt.toISOString(),
  };
}

const columnsOf = (material: MaterialRef) =>
  'catalogMaterialId' in material
    ? { catalogMaterialId: material.catalogMaterialId }
    : { materialId: material.materialId };

@Injectable()
export class PurchaseOrderRepository implements PurchaseOrderPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  findSupplier(id: string): Promise<{ id: string } | null> {
    return this.prisma.supplier.findFirst({ where: { id, deletedAt: null }, select: { id: true } });
  }

  async resolveMaterial(id: string): Promise<{ ref: MaterialRef; unit: MaterialUnit } | null> {
    // The catalog first: it is global, so the tenant filter leaves it alone.
    const catalog = await this.prisma.catalogMaterial.findFirst({ where: { id }, select: { unit: true } });
    if (catalog) {
      return { ref: { catalogMaterialId: id }, unit: catalog.unit as MaterialUnit };
    }
    const own = await this.prisma.material.findFirst({ where: { id, deletedAt: null }, select: { unit: true } });
    return own ? { ref: { materialId: id }, unit: own.unit as MaterialUnit } : null;
  }

  async issue(order: NewPurchaseOrder, year: number): Promise<IPurchaseOrder> {
    return this.prisma.$transaction(async (tx) => {
      // Raw SQL is not seen by the tenant filter, so the company is written by
      // hand — the caller's own, from the token (docs/09 §7). One statement:
      // two orders issued at once wait on the row lock and get two numbers.
      const [{ last }] = await tx.$queryRaw<{ last: number }[]>`
        INSERT INTO "public"."purchase_order_counters" ("organization_id", "year", "last")
        VALUES (${order.organizationId}::uuid, ${year}, 1)
        ON CONFLICT ("organization_id", "year")
        DO UPDATE SET "last" = "purchase_order_counters"."last" + 1
        RETURNING "last"`;

      await tx.purchaseOrder.create({
        data: {
          id: order.id,
          organizationId: order.organizationId,
          worksiteId: order.worksiteId,
          supplierId: order.supplierId,
          year,
          number: last,
          orderedOn: new Date(`${order.orderedOn}T00:00:00Z`),
          expectedOn: order.expectedOn ? new Date(`${order.expectedOn}T00:00:00Z`) : null,
          notes: order.notes,
          createdById: order.createdById,
          lines: {
            create: order.lines.map((line, position) => ({
              organizationId: order.organizationId,
              position,
              ...columnsOf(line.material),
              unit: line.unit,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              lineTotal: line.lineTotal,
            })),
          },
        },
      });
      return toPurchaseOrder(await tx.purchaseOrder.findUniqueOrThrow({ where: { id: order.id }, include: FULL }));
    });
  }

  async findById(id: string): Promise<IPurchaseOrder | null> {
    const row = await this.prisma.purchaseOrder.findFirst({ where: { id }, include: FULL });
    return row ? toPurchaseOrder(row) : null;
  }

  async findIssued(id: string): Promise<IssuedOrder | null> {
    const row = await this.prisma.purchaseOrder.findFirst({ where: { id }, include: FULL });
    return row ? { order: toPurchaseOrder(row), createdById: row.createdById } : null;
  }

  async listForWorksite(worksiteId: string): Promise<IPurchaseOrder[]> {
    const rows = await this.prisma.purchaseOrder.findMany({
      where: { worksiteId },
      include: FULL,
      orderBy: [{ year: 'desc' }, { number: 'desc' }],
    });
    return rows.map(toPurchaseOrder);
  }

  async end(
    id: string,
    ending: 'cancelled' | 'closed',
    change: { byId: string; reason: string; at: Date },
  ): Promise<IPurchaseOrder | null> {
    const ended = await this.prisma.$transaction(async (tx) => {
      // Lock the open order first, as a delivery does: once we hold it, every
      // delivery already written is committed, and a new one waits for us.
      const { count } = await tx.purchaseOrder.updateMany({
        where: { id, status: 'ordered' },
        data: { updatedAt: change.at },
      });
      if (count === 0) {
        return false;
      }
      // A fresh statement, so it reads what was committed before the lock.
      const delivered = (await tx.delivery.count({ where: { purchaseOrderId: id } })) > 0;
      if (delivered !== (ending === 'closed')) {
        return false;
      }
      await tx.purchaseOrder.update({
        where: { id },
        data:
          ending === 'cancelled'
            ? { status: 'cancelled', cancelledAt: change.at, cancelledById: change.byId, cancelReason: change.reason }
            : { status: 'closed', closedAt: change.at, closedById: change.byId, closeReason: change.reason },
      });
      return true;
    });
    return ended ? this.findById(id) : null;
  }
}
