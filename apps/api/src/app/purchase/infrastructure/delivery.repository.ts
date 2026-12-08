import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IDelivery, MaterialUnit, purchaseOrderReference } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { NewDelivery, RecordedDelivery } from '../domain/delivery';
import { DeliveryOnCancelledOrderException, InvalidDeliveryException } from '../domain/delivery.exceptions';
import { DeliveryPort } from '../domain/delivery.port';

const FULL = {
  purchaseOrder: { select: { year: true, number: true, supplier: { select: { name: true } } } },
  lines: {
    include: {
      orderLine: {
        select: {
          position: true,
          unit: true,
          catalogMaterial: { select: { translations: { select: { locale: true, label: true } } } },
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
    orderReference: purchaseOrderReference(row.purchaseOrder.year, row.purchaseOrder.number),
    supplierName: row.purchaseOrder.supplier.name,
    deliveredOn: row.deliveredOn.toISOString().slice(0, 10),
    noteNumber: row.noteNumber,
    hasNotePhoto: row.noteFileId !== null,
    notes: row.notes,
    lines: [...row.lines]
      .sort((a, b) => a.orderLine.position - b.orderLine.position)
      .map((line) => ({
        id: line.id,
        orderLineId: line.purchaseOrderLineId,
        labels: line.orderLine.catalogMaterial
          ? Object.fromEntries(line.orderLine.catalogMaterial.translations.map((t) => [t.locale, t.label]))
          : {},
        label: line.orderLine.material?.label ?? null,
        unit: line.orderLine.unit as MaterialUnit,
        quantity: line.quantity.toNumber(),
      })),
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * A unique violation on the note's photo — named or by its columns, depending
 * on how the driver reports it. Any other one stays an error of its own.
 */
function isNoteFileClash(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = error.meta?.target;
  return Array.isArray(target)
    ? target.includes('note_file_id') || target.includes('noteFileId')
    : String(target).includes('note_file_id');
}

@Injectable()
export class DeliveryRepository implements DeliveryPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async record(delivery: NewDelivery): Promise<IDelivery> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        // Still open, locked until the delivery is written: an order closed or
        // cancelled at the same instant either waits for it, or turns it away.
        const { count } = await tx.purchaseOrder.updateMany({
          where: { id: delivery.purchaseOrderId, status: 'ordered' },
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
            noteFileId: delivery.noteFileId,
            notes: delivery.notes,
            receivedById: delivery.receivedById,
            clientId: delivery.clientId,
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
    } catch (error) {
      // The one unique a valid delivery can hit: a note's photo is one delivery's.
      if (isNoteFileClash(error)) {
        throw new InvalidDeliveryException('noteFileId', 'This photo is already another delivery’s note');
      }
      throw error;
    }
  }

  async findByClientId(clientId: string): Promise<{ delivery: IDelivery; recorded: RecordedDelivery } | null> {
    // Through the tenant filter: another company's key is simply not found.
    const row = await this.prisma.delivery.findFirst({ where: { clientId }, include: FULL });
    if (!row) {
      return null;
    }
    const delivery = toDelivery(row);
    return {
      delivery,
      recorded: {
        purchaseOrderId: row.purchaseOrderId,
        deliveredOn: delivery.deliveredOn,
        noteNumber: row.noteNumber,
        noteFileId: row.noteFileId,
        notes: row.notes,
        lines: delivery.lines.map(({ orderLineId, quantity }) => ({ orderLineId, quantity })),
      },
    };
  }

  async noteFileOf(deliveryId: string): Promise<{ fileId: string | null; worksiteId: string } | null> {
    const row = await this.prisma.delivery.findFirst({
      where: { id: deliveryId },
      select: { noteFileId: true, worksiteId: true },
    });
    return row && { fileId: row.noteFileId, worksiteId: row.worksiteId };
  }

  async listForWorksite(worksiteId: string, purchaseOrderId?: string): Promise<IDelivery[]> {
    const rows = await this.prisma.delivery.findMany({
      where: { worksiteId, ...(purchaseOrderId ? { purchaseOrderId } : {}) },
      include: FULL,
      orderBy: [{ deliveredOn: 'desc' }, { createdAt: 'desc' }],
    });
    return rows.map(toDelivery);
  }
}
