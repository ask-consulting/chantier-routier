import type { HseEventKind, HseSeverity } from '@chantia/shared';
import type { HseActionRow } from './hse-action.port';
import type { HseReportContent } from './report-content';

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
  version: number;
  victims: { workerId: string; name: string }[];
  /** Its photos' file ids, in their order. */
  photoIds: string[];
  /** Each correction, oldest first: when, by whom, why — what it said before stays in the database. */
  corrections: { at: Date; byId: string | null; reason: string }[];
  /** What was decided after it, in the order it was: the withdrawn ones included. */
  actions: HseActionRow[];
  /** Closed with no action: `reason` null once anonymised. */
  closing: { at: Date; byId: string | null; reason: string | null } | null;
}

/** Its photos: files of kind `hse_photo` sent by `reportedById` to this worksite, attached nowhere yet. */
export interface NewHseEvent extends HseReportContent {
  organizationId: string;
  worksiteId: string;
  requestId: string;
  reportedById: string;
  /** The instant it was taken at: a time ahead of it was kept as it (`contentOf`). */
  reportedAt: Date;
}

/** The safety reports of the caller's company, scoped by the tenant filter. */
export interface HsePort {
  /** The report kept under this key, of any worksite of the company. */
  byRequestId(requestId: string): Promise<HseEventRow | null>;
  /** What a report corrected since first said: its version 1 — null when it is kept no more. */
  asReported(eventId: string): Promise<HseReportContent | null>;
  /** A report of this worksite, or null — another's, unknown, or of another company alike. */
  event(worksiteId: string, eventId: string): Promise<HseEventRow | null>;
  /** The worksite's reports, newest first — only those by `reportedById` when named. */
  events(worksiteId: string, reportedById?: string): Promise<HseEventRow[]>;
  /**
   * Whether the photo is one of this report's, of this worksite, read at the
   * moment of asking — a report anonymised since, or a photo of another, is none.
   */
  hasPhoto(worksiteId: string, eventId: string, fileId: string): Promise<boolean>;
  /**
   * The workers assigned to the worksite as it is read, not deleted — the very
   * source the writing checks its victims against (`VictimNotOnWorksiteException`).
   */
  team(organizationId: string, worksiteId: string): Promise<{ workerId: string; name: string; qualification: string | null }[]>;
  /** Whether the plan line is one of this worksite's. */
  taskOnWorksite(taskId: string, worksiteId: string): Promise<boolean>;
  /**
   * Writes the report, in one transaction: each victim's assignment to the
   * worksite read under `FOR KEY SHARE` first — a team change waits for it,
   * never races it. Throws `VictimNotOnWorksiteException` for one not there,
   * `HseRequestIdTakenException` on the key's unique index.
   */
  create(event: NewHseEvent): Promise<HseEventRow>;
  /**
   * Corrects a report, in one transaction under its row's lock: what it said
   * kept as a version first, then the report, then its victims: those
   * it named already stay, whatever became of their assignment; those added are
   * held on the worksite under `FOR KEY SHARE`. Throws `HseStaleException` for one changed
   * since `readAt` or cancelled, `VictimNotOnWorksiteException`; null: unknown.
   */
  correct(correction: HseCorrection): Promise<HseEventRow | null>;
  /** Cancels a report under its lock. Throws `HseStaleException` for one cancelled already; null: unknown. */
  cancel(cancelling: HseCancelling): Promise<HseEventRow | null>;
}

/** A correction: the whole report again, why, and the `updatedAt` it was read at. */
export interface HseCorrection {
  organizationId: string;
  worksiteId: string;
  eventId: string;
  readAt: Date;
  byId: string;
  reason: string;
  kind: HseEventKind;
  severity: HseSeverity | null;
  occurredAt: Date;
  taskId: string | null;
  place: string | null;
  description: string;
  immediateActions: string | null;
  victims: string[];
  /** Every photo it has, in any order, and those added — sent by `byId`. None taken away. */
  photoIds: string[];
}

export interface HseCancelling {
  organizationId: string;
  worksiteId: string;
  eventId: string;
  byId: string;
  reason: string;
}

export const HSE_PORT = Symbol('HsePort');
