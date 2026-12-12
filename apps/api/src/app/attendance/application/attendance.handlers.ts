import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { namedAuthor } from '@shared/accounts/named-author';
import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  absenceAfter,
  absenceProblem,
  ATTENDANCE_AUTO_REASONS,
  canChangeDay,
  IDayAbsence,
  deduceTask,
  hasReason,
  hoursFor,
  IAttendanceDay,
  siteToday,
  IWorkerAttendanceMonth,
  monthBounds,
  extraHoursOf,
  monthPay,
  isPayrollAmount,
  rateOn,
  grantAllows,
  Permission,
  tasksForDay,
  leaveChangeNeedsVersion,
} from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { againIfStale, StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import {
  AbsenceWhilePresentException,
  AttendanceDayLockedException,
  AttendanceInFutureException,
  CorrectionReasonRequiredException,
  EmptyRollCallException,
  RollCallNotForWorkersException,
  TaskNotForWorkerException,
} from '../domain/exceptions/attendance.exceptions';
import { ATTENDANCE_PORT, AttendancePort, CorrectionRow } from '../domain/ports/attendance.port';
import { assembleDay } from './attendance-day';
import {
  Caller,
  GetAttendanceDayQuery,
  GetWorkerAttendanceMonthQuery,
  RecordAttendanceCommand,
  ValidateAttendanceDayCommand,
} from './attendance.messages';

/**
 * The worksite, if the caller may take its roll call: one an access of theirs
 * covers. Another worksite does not exist for them — `404`, as for progress
 * entry. Seeing it is not enough: the roll call is for whoever manages the
 * timesheets there.
 */
async function reachWorksite(port: AttendancePort, caller: Caller, worksiteId: string) {
  const exists = await port.worksiteExists(worksiteId);
  if (!exists || !grantAllows(caller.grant, Permission.WORKSITE_READ, worksiteId)) {
    throw new ResourceNotFoundException('Worksite', worksiteId);
  }
  if (!grantAllows(caller.grant, Permission.TIMESHEET_MANAGE, worksiteId)) {
    throw new RollCallNotForWorkersException();
  }
}

/** Today and the past only: tomorrow's roll call is a guess, not a record. */
function assertNotFuture(date: string, today: string = siteToday(new Date())) {
  if (date > today) {
    throw new AttendanceInFutureException();
  }
}

@QueryHandler(GetAttendanceDayQuery)
export class GetAttendanceDayHandler implements IQueryHandler<GetAttendanceDayQuery> {
  constructor(@Inject(ATTENDANCE_PORT) private readonly port: AttendancePort) {}

  async execute({ caller, worksiteId, date }: GetAttendanceDayQuery): Promise<IAttendanceDay> {
    await reachWorksite(this.port, caller, worksiteId);
    const [roster, rows] = await Promise.all([
      this.port.findRoster(worksiteId),
      this.port.findDay(worksiteId, date),
    ]);
    return assembleDay(worksiteId, date, roster, rows);
  }
}

/**
 * A worker's month on one worksite, for whoever reads its timesheets there:
 * the days the roll call kept — present or not, on which task, validated or
 * not — and, for whoever sees pay there, what they come to at the rates
 * frozen on them. A worker this worksite never had is not found, as an
 * unknown id: a worksite one reads does not list the company's workers.
 */
@QueryHandler(GetWorkerAttendanceMonthQuery)
export class GetWorkerAttendanceMonthHandler implements IQueryHandler<GetWorkerAttendanceMonthQuery> {
  constructor(@Inject(ATTENDANCE_PORT) private readonly port: AttendancePort) {}

  async execute({ caller, worksiteId, workerId, month, withPay }: GetWorkerAttendanceMonthQuery): Promise<IWorkerAttendanceMonth> {
    const exists = await this.port.worksiteExists(worksiteId);
    if (!exists || !grantAllows(caller.grant, Permission.WORKSITE_READ, worksiteId)) {
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    const worker = await this.port.findWorksiteWorker(worksiteId, workerId);
    if (!worker) {
      throw new ResourceNotFoundException('Worker', workerId);
    }
    const { first, last } = monthBounds(month);
    const rows = await this.port.findWorkerDays(worksiteId, workerId, first, last);
    return {
      ...worker,
      worksiteId,
      month,
      days: rows.map(({ date, present, absence, task, validated, hours }) => ({ date, present, absence, task, validated, hours: present ? hours : 0, extraHours: present ? extraHoursOf(hours) : 0 })),
      ...(withPay ? { pay: monthPay(rows) } : {}),
    };
  }
}

/**
 * One tap of the roll call: a worker present or absent, for how long, on
 * which task. The task is deduced when the worker is on a single one that
 * day; a task named explicitly must be one of theirs on this worksite; `null`
 * puts the day on the worksite itself, as a general cost. On a validated day,
 * a change is a correction: it needs a reason, and is kept with who made it
 * and what the day said before. The version read, when sent, must still be
 * the row's. The answer is the version the row is left at — `null` when the
 * row keeps an absence the caller neither named nor read.
 */
@CommandHandler(RecordAttendanceCommand)
export class RecordAttendanceHandler implements ICommandHandler<RecordAttendanceCommand, Date | null> {
  constructor(
    @Inject(ATTENDANCE_PORT) private readonly port: AttendancePort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute(command: RecordAttendanceCommand): Promise<Date | null> {
    const { caller, worksiteId, date, data } = command;
    await reachWorksite(this.port, caller, worksiteId);
    assertNotFuture(date);
    if (absenceProblem(data)) {
      throw new AbsenceWhilePresentException();
    }
    // Decided on the day as read, written only over that very row: changed in
    // between, it is read and decided again — once.
    return againIfStale(() => this.recordOnce(command));
  }

  private async recordOnce(command: RecordAttendanceCommand): Promise<Date | null> {
    const { caller, organizationId, worksiteId, date, workerId, data, mayCorrect } = command;
    const [roster, rows] = await Promise.all([
      this.port.findRoster(worksiteId),
      this.port.findDay(worksiteId, date),
    ]);
    const worker = roster.find((candidate) => candidate.workerId === workerId);
    const existing = rows.find((row) => row.workerId === workerId);
    if (!worker && !existing) {
      throw new ResourceNotFoundException('Worker', workerId);
    }
    const validatedAt = rows.find((row) => row.validatedAt !== null)?.validatedAt ?? null;
    if (!canChangeDay(validatedAt?.toISOString() ?? null, mayCorrect)) {
      throw new AttendanceDayLockedException();
    }
    // A validated day is what pay is computed from: changing it says why.
    if (validatedAt && !hasReason(data.reason)) {
      throw new CorrectionReasonRequiredException();
    }

    // `null` is a choice — the day on the worksite, on no task, a general
    // cost; left out, the task is deduced. A worker on no task at all always
    // lands on the worksite.
    let taskId: string | null = null;
    if (data.present && data.taskId !== null) {
      const assigned = worker?.tasks ?? [];
      if (data.taskId !== undefined) {
        if (!assigned.some((task) => task.id === data.taskId)) {
          throw new TaskNotForWorkerException();
        }
        taskId = data.taskId;
      } else {
        taskId = deduceTask(tasksForDay(assigned, date));
      }
    }

    // The rate in force that day, frozen on the row: a raise dated later does
    // not reach it, and a correction of a past day keeps that day's rate. One
    // out of bounds, copied from an old `hourly_rate`, is no rate: the day is
    // said « at no rate », to set again (decision of the tech lead, 2026-12-11).
    const inForce = data.present ? rateOn(await this.port.findRateHistory(workerId, worksiteId, taskId), date) : null;
    const rate = inForce !== null && isPayrollAmount(inForce.rate, { aboveZero: true }) ? inForce : null;

    const hours = hoursFor(data.present, data.hours);

    // Who signs, read before the row is held — the directory is another
    // connection — and only when there may be a correction: never the email.
    const mayCorrectDay = validatedAt !== null || absenceAfter(existing?.absence ?? null, data).removed;
    const author = mayCorrectDay ? await namedAuthor(this.accounts, caller.id) : null;

    // What depends on the worker's own row is decided under its lock, in the
    // transaction that writes it: no other request changes it in between.
    let unseenAbsence = false;
    const version = await this.port.record({ organizationId, worksiteId, workerId, date }, (held) => {
      // Validated since the day was read above: who may change it, and why, is
      // asked again on the day as it is.
      if (held?.validatedAt && !validatedAt) {
        throw new StaleEditException('day of the roll call');
      }
      // A leave is not overwritten by the field (docs/21): changed in any way
      // — « Present » taking a whole day off included — it needs the version
      // the caller read, judged on the day as held here, not on what a phone
      // saw. Sent when not needed, the version is ignored.
      const kept = held?.absence ?? null;
      if (leaveChangeNeedsVersion(kept, data)) {
        if (!data.expectedUpdatedAt || Date.parse(data.expectedUpdatedAt) !== held!.updatedAt.getTime()) {
          // On `absence`: the phone words it « the office set a leave that day ».
          throw new StaleEditException('leave', 'absence');
        }
      }
      const { absence, removed } = absenceAfter(kept, data);
      // Handed its version, the next tap queued on the phone would take off an
      // absence nobody there ever saw.
      unseenAbsence = absence !== null && data.absence === undefined && (!data.expectedUpdatedAt || Date.parse(data.expectedUpdatedAt) !== held!.updatedAt.getTime());
      const before = held
        ? { present: held.present, hours: held.hours, taskId: held.taskId, absence: kept }
        : { present: false, hours: 0, taskId: null, absence: null };
      const changed =
        before.present !== data.present || before.hours !== hours || before.taskId !== taskId || !sameAbsence(before.absence, absence);
      const payMode = rate?.payMode ?? null;
      const amount = rate?.rate ?? null;
      if (held && !changed) {
        // Sent again, its answer lost: the day says it already, whatever the
        // version. Only its frozen rate may be late, and is written unasked.
        if (held.payMode === payMode && held.rate === amount) {
          return { row: null };
        }
      } else if (data.expectedUpdatedAt !== undefined) {
        // Another change came since the caller read the day: theirs to choose.
        const expected = data.expectedUpdatedAt === null ? null : Date.parse(data.expectedUpdatedAt);
        if (expected !== (held?.updatedAt.getTime() ?? null)) {
          throw new StaleEditException('day of the roll call');
        }
      }
      // Only a real change to a validated day is a correction; tapping the same
      // value again leaves no trace to explain. A whole day of absence taken
      // off by « Present » is traced on any day, for the accountant to see: the
      // reason typed on a validated day, the server's own code on another.
      let correction: CorrectionRow | undefined;
      if ((validatedAt && changed) || removed) {
        // The whole day of absence came since the day was read: read again, its author with it.
        if (!author) {
          throw new StaleEditException('day of the roll call');
        }
        correction = {
          correctedById: author.id,
          correctedByLabel: author.label,
          reason: validatedAt ? data.reason!.trim() : ATTENDANCE_AUTO_REASONS.presentOnAbsence,
          before,
          ofValidatedDay: validatedAt !== null,
        };
      }
      return {
        row: { organizationId, worksiteId, workerId, date, present: data.present, hours, taskId, absence, payMode, rate: amount },
        correction,
      };
    });
    return unseenAbsence ? null : version;
  }
}

const sameAbsence = (a: IDayAbsence | null, b: IDayAbsence | null): boolean =>
  a === b || (a !== null && b !== null && a.kind === b.kind && a.part === b.part);

/**
 * Closes the day. Whoever was not tapped is recorded absent — the roll call
 * is the whole crew, not only the ones somebody remembered — then the day is
 * locked. Validating an already validated day changes nothing.
 */
@CommandHandler(ValidateAttendanceDayCommand)
export class ValidateAttendanceDayHandler implements ICommandHandler<ValidateAttendanceDayCommand> {
  constructor(@Inject(ATTENDANCE_PORT) private readonly port: AttendancePort) {}

  async execute({ caller, organizationId, worksiteId, date }: ValidateAttendanceDayCommand): Promise<void> {
    await reachWorksite(this.port, caller, worksiteId);
    assertNotFuture(date);

    const [roster, rows] = await Promise.all([
      this.port.findRoster(worksiteId),
      this.port.findDay(worksiteId, date),
    ]);
    if (rows.some((row) => row.validatedAt !== null)) {
      return;
    }
    if (roster.length === 0 && rows.length === 0) {
      throw new EmptyRollCallException();
    }
    const recorded = new Set(rows.map((row) => row.workerId));
    const absent = roster.map((worker) => worker.workerId).filter((id) => !recorded.has(id));
    await this.port.validateDay(organizationId, worksiteId, date, caller.id, absent);
  }
}

export const ATTENDANCE_HANDLERS = [
  GetAttendanceDayHandler,
  GetWorkerAttendanceMonthHandler,
  RecordAttendanceHandler,
  ValidateAttendanceDayHandler,
];
