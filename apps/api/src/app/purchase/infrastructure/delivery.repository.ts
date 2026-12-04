import { Inject, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import {
  IDelivery,
  MaterialUnit,
  purchaseOrderReference,
} from "@chantia/shared";
import {
  TENANT_PRISMA,
  TenantPrismaClient,
} from "@shared/prisma/tenant-prisma.client";
import { NewDelivery } from "../domain/delivery";
import { DeliveryPort } from "../domain/delivery.port";
import { DeliveryOnCancelledOrderException } from "../domain/delivery.exceptions";

const FULL = {
  purchaseOrder: {
    select: { year: true, number: true, supplier: { select: { name: true } } },
  },
  lines: {
    include: {
      orderLine: {
        select: {
          position: true,
          unit: true,
          catalogMaterial: {
            select: { translations: { select: { locale: true, label: true } } },
          },
          material: { select: { label: true } },
        },
      },
    },
  },
} as const;

type Row = Prisma.DeliveryGetPayload<{ include: typeof FULL }>;

export function toDelivery(row: Row): IDelivery {
  return {
    id: row.id,
    worksiteId: row.worksiteId,
    purchaseOrderId: row.purchaseOrderId,
    orderReference: purchaseOrderReference(
      row.purchaseOrder.year,
      row.purchaseOrder.number,
    ),
    supplierName: row.purchaseOrder.supplier.name,
    deliveredOn: row.deliveredOn.toISOString().slice(0, 10),
    noteNumber: row.noteNumber,
    notes: row.notes,
    lines: [...row.lines]
      .sort((a, b) => a.orderLine.position - b.orderLine.position)
      .map((line) => ({
        id: line.id,
        orderLineId: line.purchaseOrderLineId,
        labels: line.orderLine.catalogMaterial
          ? Object.fromEntries(
              line.orderLine.catalogMaterial.translations.map((t) => [
                t.locale,
                t.label,
              ]),
            )
          : {},
        label: line.orderLine.material?.label ?? null,
        unit: line.orderLine.unit as MaterialUnit,
        quantity: line.quantity.toNumber(),
      })),
    createdAt: row.createdAt.toISOString(),
  };
}

@Injectable()
export class DeliveryRepository implements DeliveryPort {
  constructor(
    @Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient,
  ) {}

  async record(delivery: NewDelivery): Promise<IDelivery> {
    const row = await this.prisma.$transaction(async (tx) => {
      // Still open, locked until the delivery is written: an order closed or
      // cancelled at the same instant either waits for it, or turns it away.
      const { count } = await tx.purchaseOrder.updateMany({
        where: { id: delivery.purchaseOrderId, status: "ordered" },
        data: { updatedAt: new Date() },
      });
      if (count === 0) {
        throw new DeliveryOnCancelledOrderException();
      }
      return tx.delivery.create({
        data: {
          id: delivery.id,
          organizationId: delivery.organizationId,
          worksiteId: delivery.worksiteId,
          purchaseOrderId: delivery.purchaseOrderId,
          deliveredOn: new Date(`${delivery.deliveredOn}T00:00:00Z`),
          noteNumber: delivery.noteNumber,
          notes: delivery.notes,
          receivedById: delivery.receivedById,
          lines: {
            create: delivery.lines.map((line) => ({
              organizationId: delivery.organizationId,
              purchaseOrderLineId: line.orderLineId,
              quantity: line.quantity,
            })),
          },
        },
        include: FULL,
      });
    });
    return toDelivery(row);
  }

  async listForWorksite(worksiteId: string): Promise<IDelivery[]> {
    const rows = await this.prisma.delivery.findMany({
      where: { worksiteId },
      include: FULL,
      orderBy: [{ deliveredOn: "desc" }, { createdAt: "desc" }],
    });
    return rows.map(toDelivery);
  }
}
