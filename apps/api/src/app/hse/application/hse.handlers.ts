import { ForbiddenException, Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  grantAllows,
  hseEventProblems,
  hseOccurredAt,
  HSE_ERRORS,
  HSE_LIMITS,
  HseEventKind,
  type IAccessGrant,
  type ICancelHseEvent,
  type ICorrectHseEvent,
  type ICreateHseEvent,
  type IHsePhotoLink,
  type IHseTeamMember,
  isDay,
  reportDateInRange,
  siteToday,
  type IHseEvent,
  type IHseEventCreated,
  Permission,
  saysSomething,
} from '@chantia/shared';
import { FILE_STORE, FileStore } from '@src/app/files/domain/file.ports';
import { ACCOUNT_NAMES, AccountNames } from '@shared/accounts/account-names.port';
import { UNNAMED_AUTHOR } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { HseEventRefusedException, HseReasonRefusedException, HseRequestIdTakenException, HseTeamDateRefusedException } from '../domain/hse.exceptions';
import { HSE_PORT, HsePort, HseEventRow } from '../domain/hse.port';

/** The caller as the safety routes need them: who, and what the guard loaded. */
export interface HseCaller {
  id: string;
  external: boolean;
  grant: IAccessGrant;
}

/** What the caller reads of this worksite's reports: everything, their own, or nothing. */
type Reach = 'all' | 'own';

/**
 * The reach on a worksite (docs/36 §5): `hse:read` reads every report; the
 * author, under `hse:report`, their own — a deleted account none, its id gone.
 * An outside party never sees one in the MVP, whatever its profile says.
 */
function reachOf(caller: HseCaller, worksiteId: string): Reach {
  if (!caller.external && grantAllows(caller.grant, Permission.HSE_READ, worksiteId)) {
    return 'all';
  }
  if (!caller.external && grantAllows(caller.grant, Permission.HSE_REPORT, worksiteId)) {
    return 'own';
  }
  // The guard's own refusal, word for word: nothing tells this route from another.
  throw new ForbiddenException(`Missing permission: ${Permission.HSE_READ}`);
}

/** What a manager reads back of what they changed: everything under `hse:read`, the author's view otherwise. */
const viewOf = (caller: HseCaller, worksiteId: string): Reach => (grantAllows(caller.grant, Permission.HSE_READ, worksiteId) ? 'all' : 'own');

async function labels(names: AccountNames, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  if (wanted.length === 0) {
    return new Map();
  }
  const found = await names.names(wanted);
  return new Map(found.map((account) => [account.id, `${account.firstName} ${account.lastName}`.trim() || UNNAMED_AUTHOR]));
}

/**
 * The one way a report goes out. Without `hse:read` — its author — no
 * victim's name, no photo, no reason of a change: counts and days only.
 */
export async function hseEventViews(names: AccountNames, rows: readonly HseEventRow[], reach: Reach): Promise<IHseEvent[]> {
  const named = await labels(names, rows.flatMap((row) => [row.reportedById, row.cancelledById, ...row.corrections.map((one) => one.byId)]));
  const label = (id: string | null): string | null => (id === null ? null : (named.get(id) ?? null));
  const full = reach === 'all';
  return rows.map((row) => ({
    id: row.id,
    worksiteId: row.worksiteId,
    kind: row.kind,
    occurredAt: row.occurredAt.toISOString(),
    taskId: row.taskId,
    place: row.place,
    description: row.description,
    victims: full ? row.victims : null,
    severity: row.severity,
    immediateActions: row.immediateActions,
    photos: full ? row.photoIds.map((id) => ({ id })) : null,
    photoCount: row.photoIds.length,
    reportedByLabel: label(row.reportedById),
    reportedAt: row.reportedAt.toISOString(),
    cancelled: row.cancelledAt ? { at: row.cancelledAt.toISOString(), byLabel: label(row.cancelledById), reason: full ? row.cancelReason : null } : null,
    closing: null,
    corrections: row.corrections.map((one) => ({ at: one.at.toISOString(), byLabel: label(one.byId), reason: full ? one.reason : null })),
    actions: [],
    // No action is decided before HSE-4: an accident is open, a near miss has nothing waiting.
    state: row.kind === HseEventKind.ACCIDENT ? 'open' : 'closed',
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/** Whether a list names one id twice. */
const repeated = (ids: readonly string[] | undefined): boolean => (ids ?? []).length !== new Set(ids ?? []).size;

const text = (value: string | null | undefined): string | null => (value !== null && value !== undefined && saysSomething(value) ? value : null);

export class ReportHseEventCommand {
  constructor(
    public readonly organizationId: string,
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
    public readonly data: ICreateHseEvent,
    public readonly now: Date = new Date(),
  ) {}
}

/**
 * Takes a report (docs/36 §2), in the order the tech lead set: the right on
 * this worksite first — the guard, and an outside party refused here; then
 * the key, before any rule: the same author's report on this worksite is
 * given back, any other use of it 409; then what the report must say; the
 * victims last, under the lock of their assignment.
 */
@CommandHandler(ReportHseEventCommand)
export class ReportHseEventHandler implements ICommandHandler<ReportHseEventCommand> {
  constructor(
    @Inject(HSE_PORT) private readonly hse: HsePort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ organizationId, caller, worksiteId, data, now }: ReportHseEventCommand): Promise<IHseEventCreated> {
    if (caller.external) {
      throw new ForbiddenException(`Missing permission: ${Permission.HSE_REPORT}`);
    }
    const replay = await this.replayOf(data.requestId, caller, worksiteId);
    if (replay) {
      return replay;
    }

    const problems = hseEventProblems(data, now);
    // Each photo once: the files and their owner are checked under lock, in the writing.
    if (repeated(data.photoIds) && !problems.some((problem) => problem.field === 'photoIds')) {
      problems.push({ field: 'photoIds', code: HSE_ERRORS.invalid });
    }
    const taskId = data.taskId ?? null;
    if (taskId !== null && !(await this.hse.taskOnWorksite(taskId, worksiteId))) {
      problems.push({ field: 'taskId', code: HSE_ERRORS.invalid });
    }
    if (problems.length > 0) {
      throw new HseEventRefusedException(problems);
    }

    const accident = data.kind === HseEventKind.ACCIDENT;
    try {
      const row = await this.hse.create({
        organizationId,
        worksiteId,
        requestId: data.requestId,
        kind: data.kind,
        severity: accident ? data.severity! : null,
        occurredAt: new Date(hseOccurredAt(data.occurredAt, now)),
        taskId,
        place: text(data.place),
        // Said something: the body's rule (`PlainText`, required).
        description: data.description,
        immediateActions: text(data.immediateActions),
        reportedById: caller.id,
        victims: accident ? data.victims! : [],
        photoIds: data.photoIds ?? [],
      });
      const [view] = await hseEventViews(this.names, [row], reachOf(caller, worksiteId));
      return { ...view!, replayed: false };
    } catch (error) {
      // Sent twice at once: the other request took the key first — the same report, given back.
      if (error instanceof HseRequestIdTakenException) {
        const raced = await this.replayOf(data.requestId, caller, worksiteId);
        if (raced) {
          return raced;
        }
      }
      throw error;
    }
  }

  private async replayOf(requestId: string, caller: HseCaller, worksiteId: string): Promise<IHseEventCreated | null> {
    const found = await this.hse.byRequestId(requestId);
    if (!found) {
      return null;
    }
    if (found.reportedById !== caller.id || found.worksiteId !== worksiteId) {
      throw new HseRequestIdTakenException();
    }
    const [view] = await hseEventViews(this.names, [found], reachOf(caller, worksiteId));
    return { ...view!, replayed: true };
  }
}

export class GetHseEventsQuery {
  constructor(
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
  ) {}
}

/** The worksite's reports, newest first: all of them under `hse:read`, the author's own otherwise. */
@QueryHandler(GetHseEventsQuery)
export class GetHseEventsHandler implements IQueryHandler<GetHseEventsQuery> {
  constructor(
    @Inject(HSE_PORT) private readonly hse: HsePort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ caller, worksiteId }: GetHseEventsQuery): Promise<IHseEvent[]> {
    const reach = reachOf(caller, worksiteId);
    const rows = await this.hse.events(worksiteId, reach === 'own' ? caller.id : undefined);
    return hseEventViews(this.names, rows, reach);
  }
}

export class GetHseEventQuery {
  constructor(
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
    public readonly eventId: string,
  ) {}
}

/** One report: another's, to its author without `hse:read`, is as unknown — 404, never 403. */
@QueryHandler(GetHseEventQuery)
export class GetHseEventHandler implements IQueryHandler<GetHseEventQuery> {
  constructor(
    @Inject(HSE_PORT) private readonly hse: HsePort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ caller, worksiteId, eventId }: GetHseEventQuery): Promise<IHseEvent> {
    const reach = reachOf(caller, worksiteId);
    const row = await this.hse.event(worksiteId, eventId);
    if (!row || (reach === 'own' && row.reportedById !== caller.id)) {
      throw new ResourceNotFoundException('HseEvent', eventId);
    }
    const [view] = await hseEventViews(this.names, [row], reach);
    return view!;
  }
}

/**
 * What a correction or a cancelling must say: something, within `reasonMax` —
 * kept and counted trimmed, as the screens send it.
 */
function reasonOf(sent: string, missing: string): string {
  const reason = sent.trim();
  if (!saysSomething(reason)) {
    throw new HseReasonRefusedException(missing);
  }
  if ([...reason].length > HSE_LIMITS.reasonMax) {
    throw new HseReasonRefusedException(HSE_ERRORS.reasonTooLong, { max: HSE_LIMITS.reasonMax });
  }
  return reason;
}

export class CorrectHseEventCommand {
  constructor(
    public readonly organizationId: string,
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
    public readonly eventId: string,
    public readonly data: ICorrectHseEvent,
  ) {}
}

/**
 * Corrects a report (docs/36 §2.1), `hse:manage` on its worksite — checked by
 * the guard, an outside party refused here. Then the report: unknown, 404;
 * then why; then what it must say, against the clock of its reporting —
 * corrected ten days on, it is not too old; then, under its lock, the version
 * read (`updatedAt`) and the victims.
 */
@CommandHandler(CorrectHseEventCommand)
export class CorrectHseEventHandler implements ICommandHandler<CorrectHseEventCommand> {
  constructor(
    @Inject(HSE_PORT) private readonly hse: HsePort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ organizationId, caller, worksiteId, eventId, data }: CorrectHseEventCommand): Promise<IHseEvent> {
    if (caller.external) {
      throw new ForbiddenException(`Missing permission: ${Permission.HSE_MANAGE}`);
    }
    const current = await this.hse.event(worksiteId, eventId);
    if (!current) {
      throw new ResourceNotFoundException('HseEvent', eventId);
    }
    const reason = reasonOf(data.reason, HSE_ERRORS.reasonRequired);
    const problems = hseEventProblems({ ...data, requestId: current.requestId }, current.reportedAt);
    if (repeated(data.photoIds) && !problems.some((problem) => problem.field === 'photoIds')) {
      problems.push({ field: 'photoIds', code: HSE_ERRORS.invalid });
    }
    const taskId = data.taskId ?? null;
    if (taskId !== null && !(await this.hse.taskOnWorksite(taskId, worksiteId))) {
      problems.push({ field: 'taskId', code: HSE_ERRORS.invalid });
    }
    if (problems.length > 0) {
      throw new HseEventRefusedException(problems);
    }
    const accident = data.kind === HseEventKind.ACCIDENT;
    const row = await this.hse.correct({
      organizationId,
      worksiteId,
      eventId,
      readAt: new Date(data.updatedAt),
      byId: caller.id,
      reason,
      kind: data.kind,
      severity: accident ? data.severity! : null,
      occurredAt: new Date(hseOccurredAt(data.occurredAt, current.reportedAt)),
      taskId,
      place: text(data.place),
      description: data.description,
      immediateActions: text(data.immediateActions),
      victims: accident ? data.victims! : [],
      photoIds: data.photoIds ?? [],
    });
    if (!row) {
      throw new ResourceNotFoundException('HseEvent', eventId);
    }
    const [view] = await hseEventViews(this.names, [row], viewOf(caller, worksiteId));
    return view!;
  }
}

export class CancelHseEventCommand {
  constructor(
    public readonly organizationId: string,
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
    public readonly eventId: string,
    public readonly data: ICancelHseEvent,
  ) {}
}

/** Cancels a report made by mistake, with why: kept, shown as cancelled, frozen from then on. Twice: 409. */
@CommandHandler(CancelHseEventCommand)
export class CancelHseEventHandler implements ICommandHandler<CancelHseEventCommand> {
  constructor(
    @Inject(HSE_PORT) private readonly hse: HsePort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ organizationId, caller, worksiteId, eventId, data }: CancelHseEventCommand): Promise<IHseEvent> {
    if (caller.external) {
      throw new ForbiddenException(`Missing permission: ${Permission.HSE_MANAGE}`);
    }
    if (!(await this.hse.event(worksiteId, eventId))) {
      throw new ResourceNotFoundException('HseEvent', eventId);
    }
    const reason = reasonOf(data.reason, HSE_ERRORS.cancelNeedsReason);
    const row = await this.hse.cancel({ organizationId, worksiteId, eventId, byId: caller.id, reason });
    if (!row) {
      throw new ResourceNotFoundException('HseEvent', eventId);
    }
    const [view] = await hseEventViews(this.names, [row], viewOf(caller, worksiteId));
    return view!;
  }
}

export class GetHsePhotoLinkQuery {
  constructor(
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
    public readonly eventId: string,
    public readonly fileId: string,
  ) {}
}

/**
 * A photo of a report, and a URL to read it for a few minutes: `hse:read` on
 * its worksite — checked by the guard, an outside party refused here. The
 * photo read as one of this report's at the moment of asking, then the link:
 * a report anonymised since, a photo of another, unknown — the same 404.
 */
@QueryHandler(GetHsePhotoLinkQuery)
export class GetHsePhotoLinkHandler implements IQueryHandler<GetHsePhotoLinkQuery> {
  constructor(
    @Inject(HSE_PORT) private readonly hse: HsePort,
    @Inject(FILE_STORE) private readonly files: FileStore,
  ) {}

  async execute({ caller, worksiteId, eventId, fileId }: GetHsePhotoLinkQuery): Promise<IHsePhotoLink> {
    if (caller.external || !grantAllows(caller.grant, Permission.HSE_READ, worksiteId)) {
      throw new ForbiddenException(`Missing permission: ${Permission.HSE_READ}`);
    }
    const link = (await this.hse.hasPhoto(worksiteId, eventId, fileId)) ? await this.files.signedLink(fileId, worksiteId, 'hse_photo') : null;
    if (!link) {
      throw new ResourceNotFoundException('HsePhoto', fileId);
    }
    return { id: fileId, ...link };
  }
}

export class GetHseTeamQuery {
  constructor(
    public readonly organizationId: string,
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
    public readonly date: string | undefined,
    public readonly now: Date,
  ) {}
}

/**
 * Whom an accident may name (docs/36 §5, point 8): `hse:report` on the
 * worksite — checked by the guard, again here, an outside party refused. The
 * day only bounds the asking, as a report is bounded: the team is the one
 * assigned as it is read, the writing's own source. Each member built field
 * by field, by name then id.
 */
@QueryHandler(GetHseTeamQuery)
export class GetHseTeamHandler implements IQueryHandler<GetHseTeamQuery> {
  constructor(@Inject(HSE_PORT) private readonly hse: HsePort) {}

  async execute({ organizationId, caller, worksiteId, date, now }: GetHseTeamQuery): Promise<IHseTeamMember[]> {
    if (caller.external || !grantAllows(caller.grant, Permission.HSE_REPORT, worksiteId)) {
      throw new ForbiddenException(`Missing permission: ${Permission.HSE_REPORT}`);
    }
    if (typeof date !== 'string' || !isDay(date)) {
      throw new HseTeamDateRefusedException(HSE_ERRORS.invalid);
    }
    if (!reportDateInRange(date, siteToday(now))) {
      throw new HseTeamDateRefusedException(HSE_ERRORS.reportDateOutOfRange, { max: HSE_LIMITS.occurredDaysMax });
    }
    const team = await this.hse.team(organizationId, worksiteId);
    return team
      .map((member): IHseTeamMember => ({ workerId: member.workerId, name: member.name }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.workerId.localeCompare(b.workerId));
  }
}

export const HSE_HANDLERS = [ReportHseEventHandler, GetHseEventsHandler, GetHseEventHandler, CorrectHseEventHandler, CancelHseEventHandler, GetHsePhotoLinkHandler, GetHseTeamHandler];
