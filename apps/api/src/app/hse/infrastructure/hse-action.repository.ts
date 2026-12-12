import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TENANT_PRISMA, TenantPrismaClient, TenantTransaction } from '@shared/prisma/tenant-prisma.client';
import { HseActionPort, HseFollowUp } from '../domain/hse-action.port';
import { HseRequestIdTakenException } from '../domain/hse.exceptions';
import type { HseEventRow } from '../domain/hse.port';
import { lockReport } from './hse-locks';
import { toRow, WHOLE_REPORT } from './hse.repository';

@Injectable()
export class HseActionRepository implements HseActionPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async eventOfRequest(requestId: string): Promise<string | null> {
    return (await this.prisma.hseAction.findFirst({ where: { requestId }, select: { eventId: true } }))?.eventId ?? null;
  }

  async accountsOn(worksiteId: string): Promise<string[]> {
    const accesses = await this.prisma.userAccess.findMany({
      where: { OR: [{ allWorksites: true }, { worksites: { some: { worksiteId } } }] },
      select: { userId: true },
    });
    return [...new Set(accesses.map((access) => access.userId))];
  }

  async follow(
    on: { organizationId: string; worksiteId: string; eventId: string; byId: string },
    decide: (event: HseEventRow) => HseFollowUp | null,
  ): Promise<{ event: HseEventRow; written: boolean } | null> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        if (!(await lockReport(tx, on.organizationId, on.worksiteId, on.eventId))) {
          return null;
        }
        const read = async () => toRow(await tx.hseEvent.findUniqueOrThrow({ where: { id: on.eventId }, include: WHOLE_REPORT }));
        const event = await read();
        const decided = decide(event);
        if (!decided) {
          return { event, written: false };
        }
        await write(tx, on, decided);
        return { event: await read(), written: true };
      });
    } catch (error) {
      // The key taken meanwhile, on another report: the lock of this one does not hold it.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new HseRequestIdTakenException();
      }
      throw error;
    }
  }
}

async function write(tx: TenantTransaction, { organizationId, worksiteId, eventId, byId }: { organizationId: string; worksiteId: string; eventId: string; byId: string }, decided: HseFollowUp): Promise<void> {
  const at = new Date();
  switch (decided.kind) {
    case 'add': {
      const { dueOn, ...action } = decided.action;
      await tx.hseAction.create({
        data: { ...action, organizationId, worksiteId, eventId, createdById: byId, createdAt: at, dueOn: dueOn === null ? null : new Date(`${dueOn}T00:00:00Z`) },
      });
      return;
    }
    case 'done':
      await tx.hseAction.update({ where: { id: decided.actionId }, data: { doneAt: at, doneById: byId } });
      return;
    case 'withdraw':
      await tx.hseAction.update({ where: { id: decided.actionId }, data: { withdrawnAt: at, withdrawnById: byId, withdrawReason: decided.reason } });
      return;
    case 'close':
      await tx.hseEventClosing.create({ data: { organizationId, worksiteId, eventId, byId, at, reason: decided.reason } });
  }
}
