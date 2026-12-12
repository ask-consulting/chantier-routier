import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IDelivery, Locale, MaterialUnit, purchaseOrderReference } from '@chantia/shared';
import { ActivityLog } from '@shared/activity/activity-log';
import { TENANT_PRISMA, TenantPrismaClient, type TenantTransaction } from '@shared/prisma/tenant-prisma.client';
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

/**
 * The feed's lines for a delivery (docs/26 §2), one per material received,
 * in the order's order:
 * how much, in what unit, against which order — never a price. The material
 * is named as the company wrote it, or by the catalog's French word. Written
 * in the delivery's transaction: one without the other never.
 */
async function tellFeed(tx: TenantTransaction, row: Row): Promise<void> {
  const order = purchaseOrderReference(row.purchaseOrder.year, row.purchaseOrder.number);
  const lines = [...row.lines].sort((a, b) => a.orderLine.position - b.orderLine.position);
  for (const [index, line] of lines.entries()) {
    const material =
      line.orderLine.material?.label ?? line.orderLine.catalogMaterial?.translations.find((one) => one.locale === Locale.FRENCH)?.label ?? null;
    await ActivityLog.record(tx, row.organizationId, {
      worksiteId: row.worksiteId,
      kind: 'delivery.received',
      // Each line a millisecond after the one before: the feed (newest first)
      // never ties them on a random id, and the web and the phone, grouping
      // lines less than a second from a block's first and sorting them by
      // time, read them in the order's order. Past 1,000 lines, a second block.
      occurredAt: new Date(row.createdAt.getTime() + index),
      actorId: row.receivedById,
      task: null,
      subject: { id: row.id, label: material },
      params: { quantity: line.quantity.toNumber(), unit: line.orderLine.unit as MaterialUnit, order },
    });
  }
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
        const created = await tx.delivery.create({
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
        await tellFeed(tx, created);
        return created;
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
