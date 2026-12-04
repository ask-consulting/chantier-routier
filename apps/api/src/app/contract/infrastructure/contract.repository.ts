import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ContractItemOrigin,
  ICreateContractItem,
  IContractItem,
  ITaskContractItem,
  ITaskContractItemShare,
  IUpdateContractItem,
  itemAllocation,
  lineValue,
} from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { ContractItemNumberTakenException } from '../domain/contract.exceptions';
import { ContractPort } from '../domain/contract.port';

/** The partial unique index on the number — named or by its columns, as the driver reports it. */
function isNumberClash(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = error.meta?.target;
  return Array.isArray(target) ? target.includes('number') : String(target).includes('number');
}

const current = { deletedAt: null } as const;
const withShares = { tasks: { select: { plannedQuantity: true } } } as const;
type ItemRow = Prisma.ContractItemGetPayload<{ include: typeof withShares }>;

function toItem(row: ItemRow): IContractItem {
  const unitPrice = Number(row.unitPrice);
  const contractQuantity = row.contractQuantity.toNumber();
  const { allocated, overAllocated } = itemAllocation(
    contractQuantity,
    row.tasks.map((share) => share.plannedQuantity.toNumber()),
  );
  return {
    id: row.id,
    worksiteId: row.worksiteId,
    number: row.number,
    label: row.label,
    unit: row.unit,
    unitPrice,
    contractQuantity,
    contractValue: lineValue(contractQuantity, unitPrice),
    origin: row.origin as ContractItemOrigin,
    position: row.position,
    allocated,
    overAllocated,
  };
}

const shareInclude = { contractItem: { select: { number: true, label: true, unit: true, unitPrice: true } } } as const;
type ShareRow = Prisma.TaskContractItemGetPayload<{ include: typeof shareInclude }>;

function toShare(row: ShareRow): ITaskContractItem {
  const plannedQuantity = row.plannedQuantity.toNumber();
  const unitPrice = Number(row.contractItem.unitPrice);
  return {
    id: row.id,
    taskId: row.taskId,
    contractItemId: row.contractItemId,
    number: row.contractItem.number,
    label: row.contractItem.label,
    unit: row.contractItem.unit,
    plannedQuantity,
    unitPrice,
    plannedValue: lineValue(plannedQuantity, unitPrice),
  };
}

@Injectable()
export class ContractRepository implements ContractPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async listItems(worksiteId: string): Promise<IContractItem[]> {
    const rows = await this.prisma.contractItem.findMany({
      where: { worksiteId, ...current },
      include: withShares,
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toItem);
  }

  async findItem(id: string): Promise<IContractItem | null> {
    const row = await this.prisma.contractItem.findFirst({ where: { id, ...current }, include: withShares });
    return row ? toItem(row) : null;
  }

  async createItem(organizationId: string, worksiteId: string, data: ICreateContractItem): Promise<IContractItem> {
    const last = await this.prisma.contractItem.aggregate({ where: { worksiteId }, _max: { position: true } });
    return this.clashing(async () =>
      toItem(
        await this.prisma.contractItem.create({
          data: {
            organizationId,
            worksiteId,
            number: data.number,
            label: data.label,
            unit: data.unit,
            unitPrice: BigInt(data.unitPrice ?? 0),
            contractQuantity: data.contractQuantity,
            position: (last._max.position ?? 0) + 1,
          },
          include: withShares,
        }),
      ),
    );
  }

  async updateItem(id: string, data: IUpdateContractItem): Promise<IContractItem> {
    return this.clashing(async () =>
      toItem(
        await this.prisma.contractItem.update({
          where: { id },
          data: {
            number: data.number,
            label: data.label,
            unit: data.unit,
            unitPrice: data.unitPrice === undefined ? undefined : BigInt(data.unitPrice),
            contractQuantity: data.contractQuantity,
          },
          include: withShares,
        }),
      ),
    );
  }

  async deleteItem(id: string): Promise<'deleted' | 'linked' | 'missing'> {
    // The « no task on it » condition is in the very statement that deletes:
    // a link made a moment earlier keeps the item.
    const { count } = await this.prisma.contractItem.updateMany({
      where: { id, ...current, tasks: { none: {} } },
      data: { deletedAt: new Date() },
    });
    if (count === 1) {
      return 'deleted';
    }
    return (await this.prisma.contractItem.count({ where: { id, ...current } })) > 0 ? 'linked' : 'missing';
  }

  async findTask(id: string): Promise<{ worksiteId: string; isLeaf: boolean } | null> {
    const row = await this.prisma.worksiteTask.findFirst({
      where: { id },
      select: { worksiteId: true, _count: { select: { children: true } } },
    });
    return row ? { worksiteId: row.worksiteId, isLeaf: row._count.children === 0 } : null;
  }

  async currentItemIds(worksiteId: string, ids: readonly string[]): Promise<Set<string>> {
    const rows = await this.prisma.contractItem.findMany({
      where: { id: { in: [...ids] }, worksiteId, ...current },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  async taskShares(taskId: string): Promise<ITaskContractItem[]> {
    const rows = await this.prisma.taskContractItem.findMany({
      where: { taskId },
      include: shareInclude,
      orderBy: { contractItem: { position: 'asc' } },
    });
    return rows.map(toShare);
  }

  async replaceShares(
    organizationId: string,
    taskId: string,
    shares: readonly ITaskContractItemShare[],
  ): Promise<ITaskContractItem[]> {
    await this.prisma.$transaction(async (tx) => {
      await tx.taskContractItem.deleteMany({
        where: { taskId, contractItemId: { notIn: shares.map((share) => share.contractItemId) } },
      });
      for (const share of shares) {
        await tx.taskContractItem.upsert({
          where: { taskId_contractItemId: { taskId, contractItemId: share.contractItemId } },
          create: { organizationId, taskId, contractItemId: share.contractItemId, plannedQuantity: share.plannedQuantity },
          update: { plannedQuantity: share.plannedQuantity },
        });
      }
    });
    return this.taskShares(taskId);
  }

  private async clashing<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (isNumberClash(error)) {
        throw new ContractItemNumberTakenException();
      }
      throw error;
    }
  }
}
