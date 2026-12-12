import { ForbiddenException, Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  grantAllows,
  hseEventProblems,
  hseOccurredAt,
  HSE_ERRORS,
  HSE_LIMITS,
  HseEventKind,
  hseEventState,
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
  tellApart,
} from '@chantia/shared';
import { FILE_STORE, FileStore } from '@src/app/files/domain/file.ports';
import { ACCOUNT_NAMES, AccountNames } from '@shared/accounts/account-names.port';
import { UNNAMED_AUTHOR } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { HseEventRefusedException, HsePhotosRefusedException, HseRequestIdTakenException, HseTeamDateRefusedException } from '../domain/hse.exceptions';
import { reasonOf } from '../domain/follow-up';
import { contentOf, sameContent, text } from '../domain/report-content';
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
export function reachOf(caller: HseCaller, worksiteId: string): Reach {
  if (!caller.external && grantAllows(caller.grant, Permission.HSE_READ, worksiteId)) {
    return 'all';
  }
  if (!caller.external && grantAllows(caller.grant, Permission.HSE_REPORT, worksiteId)) {
    return 'own';
  }
  // The guard's own refusal, word for word: nothing tells this route from another.
  throw new ForbiddenException(`Missing permission: ${Permission.HSE_READ}`);
}

/** Correcting and cancelling ask both (docs/36 §2.3), so what comes back is whole. Said as the guard says it. */
export const NOT_A_MANAGER = `Missing permission: ${Permission.HSE_MANAGE}, ${Permission.HSE_READ}`;

/** The accounts' names by id, for the labels shown: an id unknown has none. */
export async function accountLabels(names: AccountNames, ids: readonly (string | null)[]): Promise<Map<string, string>> {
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
  const named = await accountLabels(names, rows.flatMap((row) => [row.reportedById, row.cancelledById, row.closing?.byId ?? null, ...row.corrections.map((one) => one.byId), ...row.actions.flatMap((one) => [one.ownerId, one.doneById, one.withdrawnById])]));
  const label = (id: string | null): string | null => (id === null ? null : (named.get(id) ?? null));
  const full = reach === 'all';
  return rows.map((row) => toView(row, label, full));
}

function toView(row: HseEventRow, label: (id: string | null) => string | null, full: boolean): IHseEvent {
  const change = (at: Date, byId: string | null, reason: string | null) => ({ at: at.toISOString(), byLabel: label(byId), reason: full ? reason : null });
  const said = {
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
    cancelled: row.cancelledAt ? change(row.cancelledAt, row.cancelledById, row.cancelReason) : null,
    closing: row.closing ? change(row.closing.at, row.closing.byId, row.closing.reason) : null,
    corrections: row.corrections.map((one) => change(one.at, one.byId, one.reason)),
    // What is to be done may name a person or a care: its words under `hse:read` only, as a reason's.
    actions: row.actions.map((one) => ({
      id: one.id,
      text: full ? one.text : null,
      dueOn: one.dueOn,
      ownerLabel: label(one.ownerId),
      doneAt: one.doneAt?.toISOString() ?? null,
      doneByLabel: label(one.doneById),
      withdrawn: one.withdrawnAt ? change(one.withdrawnAt, one.withdrawnById, one.withdrawReason) : null,
    })),
    updatedAt: row.updatedAt.toISOString(),
  };
  return { ...said, state: hseEventState(said) };
}

/** Whether a list names one id twice. */
const repeated = (ids: readonly string[] | undefined): boolean => (ids ?? []).length !== new Set(ids ?? []).size;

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
 * the key, before any rule: the same author's report on this worksite, sent
 * again as it was, is given back — any other use of it 409; then what the report must say; the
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
    const replay = await this.replayOf(data, caller, worksiteId);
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

    try {
      const row = await this.hse.create({ organizationId, worksiteId, requestId: data.requestId, reportedById: caller.id, reportedAt: now, ...contentOf(data, now) });
      const [view] = await hseEventViews(this.names, [row], reachOf(caller, worksiteId));
      return { ...view!, replayed: false };
    } catch (error) {
      // Sent twice at once: the other request took the key first, or its photos
      // under lock before the key is asked — the same report, given back.
      if (error instanceof HseRequestIdTakenException || error instanceof HsePhotosRefusedException) {
        const raced = await this.replayOf(data, caller, worksiteId);
        if (raced) {
          return raced;
        }
      }
      throw error;
    }
  }

  private async replayOf(data: ICreateHseEvent, caller: HseCaller, worksiteId: string): Promise<IHseEventCreated | null> {
    const found = await this.hse.byRequestId(data.requestId);
    if (!found) {
      return null;
    }
    if (found.reportedById !== caller.id || found.worksiteId !== worksiteId) {
      throw new HseRequestIdTakenException();
    }
    // Against what it said when made, a correction since or not — never « kept » said of words that were not.
    const reported = found.version === 1 ? { ...found, victims: found.victims.map((victim) => victim.workerId) } : await this.hse.asReported(found.id);
    if (!reported || !sameContent(contentOf(data, found.reportedAt), reported)) {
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
 * Corrects a report (docs/36 §2.1), `hse:manage` and `hse:read` on its worksite — checked by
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
      throw new ForbiddenException(NOT_A_MANAGER);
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
    const [view] = await hseEventViews(this.names, [row], 'all');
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
      throw new ForbiddenException(NOT_A_MANAGER);
    }
    if (!(await this.hse.event(worksiteId, eventId))) {
      throw new ResourceNotFoundException('HseEvent', eventId);
    }
    const reason = reasonOf(data.reason, HSE_ERRORS.cancelNeedsReason);
    const row = await this.hse.cancel({ organizationId, worksiteId, eventId, byId: caller.id, reason });
    if (!row) {
      throw new ResourceNotFoundException('HseEvent', eventId);
    }
    const [view] = await hseEventViews(this.names, [row], 'all');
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
 * by field, by name then id — the trade of two of the same name with them.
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
    const apart = tellApart(team);
    return team
      .map((member, index): IHseTeamMember => ({ workerId: member.workerId, name: member.name, ...apart[index] }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.workerId.localeCompare(b.workerId));
  }
}

export const HSE_HANDLERS = [ReportHseEventHandler, GetHseEventsHandler, GetHseEventHandler, CorrectHseEventHandler, CancelHseEventHandler, GetHsePhotoLinkHandler, GetHseTeamHandler];
