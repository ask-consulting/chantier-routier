import type { HseEventKind, HseSeverity } from '@chantia/shared';

/** A report as stored: accounts by id, victims by worker — named when read. */
export interface HseEventRow {
  id: string;
  worksiteId: string;
  requestId: string;
  kind: HseEventKind;
  severity: HseSeverity | null;
  occurredAt: Date;
  taskId: string | null;
  place: string | null;
  description: string | null;
  immediateActions: string | null;
  reportedById: string | null;
  reportedAt: Date;
  cancelledAt: Date | null;
  cancelledById: string | null;
  cancelReason: string | null;
  updatedAt: Date;
  victims: { workerId: string; name: string }[];
}

export interface NewHseEvent {
  organizationId: string;
  worksiteId: string;
  requestId: string;
  kind: HseEventKind;
  severity: HseSeverity | null;
  occurredAt: Date;
  taskId: string | null;
  place: string | null;
  description: string;
  immediateActions: string | null;
  reportedById: string;
  victims: string[];
}

/** The safety reports of the caller's company, scoped by the tenant filter. */
export interface HsePort {
  /** The report kept under this key, of any worksite of the company. */
  byRequestId(requestId: string): Promise<HseEventRow | null>;
  /** A report of this worksite, or null — another's, unknown, or of another company alike. */
  event(worksiteId: string, eventId: string): Promise<HseEventRow | null>;
  /** The worksite's reports, newest first — only those by `reportedById` when named. */
  events(worksiteId: string, reportedById?: string): Promise<HseEventRow[]>;
  /** Whether the plan line is one of this worksite's. */
  taskOnWorksite(taskId: string, worksiteId: string): Promise<boolean>;
  /**
   * Writes the report, in one transaction: each victim's assignment to the
   * worksite read under `FOR KEY SHARE` first — a team change waits for it,
   * never races it. Throws `VictimNotOnWorksiteException` for one not there,
   * `HseRequestIdTakenException` on the key's unique index.
   */
  create(event: NewHseEvent): Promise<HseEventRow>;
}

export const HSE_PORT = Symbol('HsePort');
