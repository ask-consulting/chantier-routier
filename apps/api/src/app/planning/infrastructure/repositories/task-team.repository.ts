import { Inject, Injectable } from '@nestjs/common';
import {
  ITaskTeam,
  ITaskWorker,
  IWorksiteWorker,
  PayBasis,
  PayMode,
  PlanNodeLevel,
  RateChangeScope,
} from '@chantia/shared';
import { filePayInForce, payInForce, rateChangeData, today } from '@shared/infrastructure/rate-history/rate-history';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { PaidAssignment, RateChange, TaskTeamPort } from '../../domain/ports/task-team.port';

const day = (value: Date): string => value.toISOString().slice(0, 10);

const WITH_WORKER = { worker: { select: { name: true, qualification: true } } } as const;

function toTaskWorker(row: {
  id: string;
  worksiteTaskId: string;
  workerId: string;
  payMode: string;
  rate: bigint;
  worker: { name: string; qualification: string | null };
}): ITaskWorker {
  return {
    id: row.id,
    taskId: row.worksiteTaskId,
    workerId: row.workerId,
    workerName: row.worker.name,
    qualification: row.worker.qualification,
    payMode: row.payMode as PayMode,
    rate: Number(row.rate),
  };
}

function toWorksiteWorker(row: {
  id: string;
  worksiteId: string;
  workerId: string;
  payMode: string;
  rate: bigint;
  worker: { name: string; qualification: string | null };
}): IWorksiteWorker {
  return {
    id: row.id,
    worksiteId: row.worksiteId,
    workerId: row.workerId,
    workerName: row.worker.name,
    qualification: row.worker.qualification,
    payMode: row.payMode as PayMode,
    rate: Number(row.rate),
  };
}

@Injectable()
export class TaskTeamRepository implements TaskTeamPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async findTask(id: string): Promise<{ worksiteId: string; level: PlanNodeLevel } | null> {
    const row = await this.prisma.worksiteTask.findFirst({
      where: { id },
      select: { worksiteId: true, level: true },
    });
    return row ? { worksiteId: row.worksiteId, level: row.level as PlanNodeLevel } : null;
  }

  async findActiveWorker(id: string): Promise<{ hourlyRate: number | null; payBasis: PayBasis | null; rate: number | null } | null> {
    const row = await this.prisma.worker.findFirst({
      where: { id, active: true, deletedAt: null },
      select: { hourlyRate: true, payBasis: true, rate: true },
    });
    if (!row) {
      return null;
    }
    // The pay in force today, read as the file reads it: a salary dated later
    // is not the assignment's yet, a rate out of bounds is none (docs/21).
    const pay = payInForce(row, (await filePayInForce(this.prisma, [id])).get(id));
    return {
      hourlyRate: pay?.payBasis === PayBasis.HOUR ? pay.rate : null,
      // A way chosen with its amount still to set stays the file's way.
      payBasis: pay?.payBasis ?? (row.payBasis as PayBasis | null),
      rate: pay?.rate ?? null,
    };
  }

  async findTeam(worksiteId: string): Promise<ITaskTeam> {
    const [workers, equipment, crew] = await Promise.all([
      this.prisma.taskWorker.findMany({
        where: { task: { worksiteId } },
        include: WITH_WORKER,
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.taskEquipment.findMany({
        where: { task: { worksiteId } },
        include: {
          assignment: {
            select: {
              startDate: true,
              endDate: true,
              equipment: { select: { designation: true } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.worksiteWorker.findMany({
        where: { worksiteId },
        include: WITH_WORKER,
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    return {
      workers: workers.map(toTaskWorker),
      equipment: equipment.map((row) => ({
        id: row.id,
        taskId: row.worksiteTaskId,
        equipmentAssignmentId: row.equipmentAssignmentId,
        designation: row.assignment.equipment.designation,
        startDate: day(row.assignment.startDate),
        endDate: day(row.assignment.endDate),
      })),
      crew: crew.map(toWorksiteWorker),
    };
  }

  async isWorkerOnTask(taskId: string, workerId: string): Promise<boolean> {
    return (
      (await this.prisma.taskWorker.count({ where: { worksiteTaskId: taskId, workerId } })) > 0
    );
  }

  async addWorker(row: {
    organizationId: string;
    taskId: string;
    workerId: string;
    payMode: PayMode;
    rate: number;
    changedById: string | null;
  }): Promise<ITaskWorker> {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.taskWorker.create({
        data: {
          organizationId: row.organizationId,
          worksiteTaskId: row.taskId,
          workerId: row.workerId,
          payMode: row.payMode,
          rate: row.rate,
        },
        include: { ...WITH_WORKER, task: { select: { worksiteId: true } } },
      });
      // The first line of this assignment's rate history: the rate it starts on.
      await tx.workerRateChange.create({
        data: rateChangeData({
          organizationId: row.organizationId,
          workerId: row.workerId,
          scope: RateChangeScope.TASK,
          worksiteId: created.task.worksiteId,
          taskId: row.taskId,
          assignmentId: created.id,
          payMode: row.payMode,
          previousRate: null,
          rate: row.rate,
          effectiveFrom: today(),
          changedById: row.changedById,
        }),
      });
      return toTaskWorker(created);
    });
  }

  async removeWorker(id: string): Promise<boolean> {
    return (await this.prisma.taskWorker.deleteMany({ where: { id } })).count > 0;
  }

  async findEquipmentAssignment(id: string): Promise<{ worksiteId: string } | null> {
    return this.prisma.equipmentAssignment.findFirst({
      where: { id },
      select: { worksiteId: true },
    });
  }

  async isEquipmentOnTask(taskId: string, equipmentAssignmentId: string): Promise<boolean> {
    return (
      (await this.prisma.taskEquipment.count({
        where: { worksiteTaskId: taskId, equipmentAssignmentId },
      })) > 0
    );
  }

  async linkEquipment(
    organizationId: string,
    taskId: string,
    equipmentAssignmentId: string,
  ): Promise<void> {
    await this.prisma.taskEquipment.create({
      data: { organizationId, worksiteTaskId: taskId, equipmentAssignmentId },
    });
  }

  async unlinkEquipment(id: string): Promise<boolean> {
    return (await this.prisma.taskEquipment.deleteMany({ where: { id } })).count > 0;
  }

  async isWorkerOnWorksite(worksiteId: string, workerId: string): Promise<boolean> {
    return (await this.prisma.worksiteWorker.count({ where: { worksiteId, workerId } })) > 0;
  }

  async attachWorker(row: {
    organizationId: string;
    worksiteId: string;
    workerId: string;
    payMode: PayMode;
    rate: number;
    changedById: string | null;
  }): Promise<IWorksiteWorker> {
    return this.prisma.$transaction(async (tx) => {
      const created = await tx.worksiteWorker.create({
        data: {
          organizationId: row.organizationId,
          worksiteId: row.worksiteId,
          workerId: row.workerId,
          payMode: row.payMode,
          rate: row.rate,
        },
        include: WITH_WORKER,
      });
      await tx.workerRateChange.create({
        data: rateChangeData({
          organizationId: row.organizationId,
          workerId: row.workerId,
          scope: RateChangeScope.WORKSITE,
          worksiteId: row.worksiteId,
          assignmentId: created.id,
          payMode: row.payMode,
          previousRate: null,
          rate: row.rate,
          effectiveFrom: today(),
          changedById: row.changedById,
        }),
      });
      return toWorksiteWorker(created);
    });
  }

  async detachWorker(id: string): Promise<boolean> {
    return (await this.prisma.worksiteWorker.deleteMany({ where: { id } })).count > 0;
  }

  async findTaskWorker(id: string): Promise<PaidAssignment | null> {
    const row = await this.prisma.taskWorker.findFirst({
      where: { id },
      include: { task: { select: { worksiteId: true } } },
    });
    return row
      ? {
          id: row.id,
          organizationId: row.organizationId,
          workerId: row.workerId,
          worksiteId: row.task.worksiteId,
          taskId: row.worksiteTaskId,
          payMode: row.payMode as PayMode,
          rate: Number(row.rate),
        }
      : null;
  }

  async findWorksiteWorker(id: string): Promise<PaidAssignment | null> {
    const row = await this.prisma.worksiteWorker.findFirst({ where: { id } });
    return row
      ? {
          id: row.id,
          organizationId: row.organizationId,
          workerId: row.workerId,
          worksiteId: row.worksiteId,
          taskId: null,
          payMode: row.payMode as PayMode,
          rate: Number(row.rate),
        }
      : null;
  }

  /** The history line of a change, from the assignment it is made on. */
  private historyLine(assignment: PaidAssignment, change: RateChange) {
    return rateChangeData({
      organizationId: assignment.organizationId,
      workerId: assignment.workerId,
      scope: assignment.taskId ? RateChangeScope.TASK : RateChangeScope.WORKSITE,
      worksiteId: assignment.worksiteId,
      taskId: assignment.taskId,
      assignmentId: assignment.id,
      payMode: change.payMode,
      previousRate: assignment.rate,
      rate: change.rate,
      effectiveFrom: change.effectiveFrom,
      reason: change.reason,
      changedById: change.changedById,
    });
  }

  async changeTaskWorkerRate(assignment: PaidAssignment, change: RateChange): Promise<ITaskWorker> {
    const [updated] = await this.prisma.$transaction([
      this.prisma.taskWorker.update({
        where: { id: assignment.id },
        data: { payMode: change.payMode, rate: change.rate },
        include: WITH_WORKER,
      }),
      this.prisma.workerRateChange.create({ data: this.historyLine(assignment, change) }),
    ]);
    return toTaskWorker(updated);
  }

  async changeWorksiteWorkerRate(
    assignment: PaidAssignment,
    change: RateChange,
  ): Promise<IWorksiteWorker> {
    const [updated] = await this.prisma.$transaction([
      this.prisma.worksiteWorker.update({
        where: { id: assignment.id },
        data: { payMode: change.payMode, rate: change.rate },
        include: WITH_WORKER,
      }),
      this.prisma.workerRateChange.create({ data: this.historyLine(assignment, change) }),
    ]);
    return toWorksiteWorker(updated);
  }
}
