import { Prisma } from '@prisma/client';
import { ACTIVITY_SUBJECT, activityParamsProblems, type ActivityKind, type ActivityParams, moneyKeysIn } from '@chantia/shared';
import type { TenantTransaction } from '@shared/prisma/tenant-prisma.client';

/** One event to tell, as the module that did it knows it. */
export interface ActivityEventInput<K extends ActivityKind = ActivityKind> {
  worksiteId: string;
  kind: K;
  occurredAt: Date;
  /** The account that did it; null for what nobody signed. */
  actorId: string | null;
  task: { id: string; label: string } | null;
  /**
   * The source, to open it, and its name when the kind has one
   * (`ACTIVITY_SUBJECT`) — never a worker's: kept frozen, it could never be
   * erased. A worker is named when the feed is read, by `id`, within the
   * company — as the actor and the task: never by a raw join.
   */
  subject: { id: string; label: string | null } | null;
  params: ActivityParams[K];
}

/**
 * The one way an event is written (docs/26 §3): in the transaction of what it
 * tells, so that one is never without the other. An event off the contract —
 * a key not listed, a value of the wrong shape, a word of money, a name where
 * its kind has none or a worker's — is a fault of the code that wrote it: it throws, and
 * the write it rode with is undone. Nothing else writes `activity_events`
 * (an ESLint rule refuses it).
 */
export const ActivityLog = {
  async record<K extends ActivityKind>(tx: TenantTransaction, organizationId: string, event: ActivityEventInput<K>): Promise<void> {
    const problems = [...activityParamsProblems(event.kind, event.params), ...moneyKeysIn(event.params)];
    const subject = ACTIVITY_SUBJECT[event.kind];
    if (event.subject?.label != null && (subject === null || subject === 'worker')) {
      problems.push('subject.label');
    }
    if (problems.length > 0) {
      throw new Error(`An activity event ${event.kind} off its contract: ${problems.join(', ')}`);
    }
    await tx.activityEvent.create({
      data: {
        organizationId,
        worksiteId: event.worksiteId,
        kind: event.kind,
        occurredAt: event.occurredAt,
        actorId: event.actorId,
        taskId: event.task?.id ?? null,
        taskLabel: event.task?.label ?? null,
        subjectId: event.subject?.id ?? null,
        subjectLabel: event.subject?.label ?? null,
        params: event.params as Prisma.InputJsonObject,
      },
    });
  },
};
