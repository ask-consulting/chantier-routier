import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ICompletionEvent, WorksiteStatus } from '@chantia/shared';
import type { NamedAuthor } from '@shared/accounts/named-author';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { Changed, CompletionClientIdClash, CompletionPort, DoneOutcome, KeyedDone, PercentageOutcome, ReopenOutcome, TaskRef, TaskRefusal } from '../domain/completion.port';

type Tx = Parameters<Parameters<TenantPrismaClient['$transaction']>[0]>[0];

const SHOWN = { id: true, kind: true, at: true, byLabel: true, reason: true } as const satisfies Prisma.TaskCompletionSelect;
type Shown = Prisma.TaskCompletionGetPayload<{ select: typeof SHOWN }>;

const toEvent = (row: Shown): ICompletionEvent => ({ id: row.id, kind: row.kind, at: row.at.toISOString(), byLabel: row.byLabel, reason: row.reason });

/** The key's unique index broke: another request wrote under it first. */
const keyClash = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && String(error.meta?.target ?? '').includes('client_id');

interface Locked {
  worksiteId: string;
  progress: number;
  latest: ICompletionEvent | null;
}

/** A mark written: the event, the progress at 100, no longer to requalify — one way for `done` and for a percentage at 100. */
async function writeDone(tx: Tx, task: TaskRef, locked: Locked, by: NamedAuthor | null, key: { clientId: string; digest: string } | null): Promise<ICompletionEvent> {
  const event = await tx.taskCompletion.create({
    data: {
      id: randomUUID(),
      organizationId: task.organizationId,
      worksiteId: locked.worksiteId,
      taskId: task.id,
      kind: 'done',
      // No author: a task found at 100 with no mark, taken over as the migration did.
      byId: by?.id ?? null,
      byLabel: by?.label ?? null,
      ...(key ? { clientId: key.clientId, requestDigest: key.digest } : {}),
    },
    select: SHOWN,
  });
  // The plan, the cost and the pay read the progress as before; the trigger dates it.
  await tx.worksiteTask.update({ where: { id: task.id }, data: { progress: 100, requalify: false } });
  return toEvent(event);
}

@Injectable()
export class CompletionRepository implements CompletionPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async findByClientId(clientId: string): Promise<KeyedDone | null> {
    const row = await this.prisma.taskCompletion.findFirst({
      where: { clientId },
      select: { ...SHOWN, taskId: true, byId: true, requestDigest: true },
    });
    return row ? { event: toEvent(row), taskId: row.taskId, authorId: row.byId, requestDigest: row.requestDigest ?? '' } : null;
  }

  markDone(task: TaskRef, by: NamedAuthor, basedOn: string | null, key: { clientId: string; digest: string }): Promise<DoneOutcome> {
    return this.write<DoneOutcome>(task, async (tx, locked) => {
      // Only an event that is not the one read stops it: with none, nothing changed it.
      if (locked.latest && locked.latest.id !== basedOn) {
        return changed(locked.latest);
      }
      // Done already, and the caller knew it: nothing new.
      if (locked.latest?.kind === 'done') {
        return { kind: 'already', event: locked.latest };
      }
      return { kind: 'written', event: await writeDone(tx, task, locked, by, key) };
    }).catch((error: unknown) => {
      throw keyClash(error) ? new CompletionClientIdClash() : error;
    });
  }

  reopen(task: TaskRef, by: NamedAuthor, basedOn: string | null, reason: string): Promise<ReopenOutcome> {
    return this.write<ReopenOutcome>(task, async (tx, locked) => {
      // Only an event that is not the one read stops it: with none, nothing changed it.
      if (locked.latest && locked.latest.id !== basedOn) {
        return changed(locked.latest);
      }
      if (locked.latest?.kind !== 'done') {
        return { kind: 'notDone' };
      }
      const event = await tx.taskCompletion.create({
        data: { id: randomUUID(), organizationId: task.organizationId, worksiteId: locked.worksiteId, taskId: task.id, kind: 'reopened', byId: by.id, byLabel: by.label, reason },
        select: SHOWN,
      });
      await tx.worksiteTask.update({ where: { id: task.id }, data: { progress: 0 } });
      return { kind: 'written', event: toEvent(event) };
    });
  }

  async enterPercentage(taskId: string, by: NamedAuthor, progress: number, previous?: number): Promise<PercentageOutcome> {
    // The company, read through the tenant filter: the caller's, or no task at all.
    const found = await this.prisma.worksiteTask.findFirst({ where: { id: taskId }, select: { organizationId: true } });
    if (!found) {
      return 'unknown';
    }
    const task = { id: taskId, organizationId: found.organizationId };
    return this.write<PercentageOutcome>(task, async (tx, locked) => {
      if (previous !== undefined && locked.progress !== previous) {
        return 'changed';
      }
      if (locked.latest?.kind === 'done') {
        // Done already: 100 again changes nothing; lower is reopening, which says why — not here.
        return progress === 100 ? 'written' : 'manualRemoved';
      }
      if (progress === 100) {
        await writeDone(tx, task, locked, by, null);
        return 'written';
      }
      if (locked.progress >= 100) {
        // At 100 with no mark (an older entry, children or items removed since):
        // done all the same — taken over here, under the lock; lowering it is reopening.
        await writeDone(tx, task, locked, null, null);
        return 'manualRemoved';
      }
      // A percentage between: entered by hand, so to requalify; 0 is simply « to do ».
      await tx.worksiteTask.update({ where: { id: taskId }, data: { progress, ...(progress > 0 ? { requalify: true } : {}) } });
      return 'written';
    });
  }

  async list(taskId: string): Promise<ICompletionEvent[]> {
    const rows = await this.prisma.taskCompletion.findMany({ where: { taskId }, orderBy: { seq: 'desc' }, select: SHOWN });
    return rows.map(toEvent);
  }

  /**
   * Locks the task, then reads what decides: one event at a time per task, in
   * order. Raw SQL escapes the tenant filter: every table read names the company.
   */
  private write<T>(task: TaskRef, work: (tx: Tx, locked: Locked) => Promise<T>): Promise<T | TaskRefusal> {
    return this.prisma.$transaction(async (tx) => {
      // The lock first, alone: a statement reads as it began, so what decides is
      // read by the next one — a list of items or a quantity of its own written
      // while this waited is seen (docs/27).
      await tx.$queryRaw`SELECT 1 FROM "public"."worksite_tasks" WHERE "id" = ${task.id}::uuid AND "organization_id" = ${task.organizationId}::uuid FOR UPDATE`;
      const [row] = await tx.$queryRaw<{ worksiteId: string; progress: number; status: string; isControl: boolean; hasChildren: boolean; measured: boolean }[]>`
        SELECT t."worksite_id" AS "worksiteId", t."progress" AS "progress", w."status"::text AS "status", t."is_control" AS "isControl",
               EXISTS (SELECT 1 FROM "public"."worksite_tasks" "c" WHERE "c"."parent_id" = t."id" AND "c"."organization_id" = ${task.organizationId}::uuid) AS "hasChildren",
               EXISTS (SELECT 1 FROM "public"."task_contract_items" "s" WHERE "s"."task_id" = t."id" AND "s"."organization_id" = ${task.organizationId}::uuid) AS "measured"
        FROM "public"."worksite_tasks" "t"
        JOIN "public"."worksites" "w" ON "w"."id" = "t"."worksite_id" AND "w"."organization_id" = ${task.organizationId}::uuid AND "w"."deleted_at" IS NULL
        WHERE "t"."id" = ${task.id}::uuid AND "t"."organization_id" = ${task.organizationId}::uuid`;
      const refusal: TaskRefusal | null = !row
        ? 'unknown'
        : row.status === WorksiteStatus.COMPLETED
          ? 'completed'
          : row.hasChildren
            ? 'children'
            : row.isControl
              ? 'control'
              : row.measured
                ? 'measured'
                : null;
      if (refusal) {
        return refusal;
      }
      const latest = await tx.taskCompletion.findFirst({ where: { taskId: task.id }, orderBy: { seq: 'desc' }, select: SHOWN });
      return work(tx, { worksiteId: row!.worksiteId, progress: row!.progress, latest: latest ? toEvent(latest) : null });
    });
  }
}

const changed = (latest: ICompletionEvent): Changed => ({ kind: 'changed', latest });
