import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { grantAllows, IJournalDay, IJournalDaySummary, IJournalEntry, JOURNAL_REASON_MAX, Permission, saysSomething } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { namedAuthor } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { FILE_STORE, FileStore } from '@src/app/files/domain/file.ports';
import {
  InvalidJournalInputException,
  JournalClientIdTakenException,
  JournalDayClosedException,
  JournalDayInFutureException,
  JournalEntryAlreadyWithdrawnException,
  JournalEntryNotYoursException,
  JournalPhotoGoneException,
  JournalPhotoTakenException,
  JournalWeatherChangedException,
} from '../domain/journal.exceptions';
import { JOURNAL_PORT, JournalEntryRow, JournalPort } from '../domain/journal.port';
import { boundNotedAt, isCalendarDay, journalDays, requestDigest, tunisDay, writableDay } from '../domain/journal-rules';
import {
  CloseJournalDayCommand,
  GetJournalDayQuery,
  GetJournalDaysQuery,
  RecordJournalEntryCommand,
  SetJournalWeatherCommand,
  WithdrawJournalEntryCommand,
} from './journal.messages';

/** A day in the address: a day of the calendar, or 400 on `date`. */
function calendarDay(date: string): string {
  if (!isCalendarDay(date)) {
    throw new InvalidJournalInputException('date', 'Not a day of the calendar');
  }
  return date;
}

/** A day that may be read or acted on: not one still to come. */
function pastOrToday(date: string, now: Date): string {
  if (calendarDay(date) > tunisDay(now)) {
    throw new JournalDayInFutureException();
  }
  return date;
}

/** A reason that says something, `JOURNAL_REASON_MAX` at most, or 400 on `field`. */
function reasonOf(text: string | null | undefined, field: string): string {
  const reason = (text ?? '').trim();
  if (!saysSomething(reason) || reason.length > JOURNAL_REASON_MAX) {
    throw new InvalidJournalInputException(field, 'A reason is required');
  }
  return reason;
}

/** The photos of notes, each with a short-lived link: the page is read again for fresh ones. */
async function withLinks(files: FileStore, worksiteId: string, rows: readonly JournalEntryRow[]): Promise<IJournalEntry[]> {
  return Promise.all(
    rows.map(async ({ photoFileIds, ...entry }) => {
      const links = await Promise.all(photoFileIds.map((fileId) => files.signedLink(fileId, worksiteId, 'journal_photo')));
      return {
        ...entry,
        photos: links.flatMap((link, index) => (link ? [{ fileId: photoFileIds[index]!, url: link.url, expiresAt: link.expiresAt }] : [])),
      };
    }),
  );
}

/** The page of a day: its own row if it has one, its notes, and its facts worked out now. */
async function dayPage(journal: JournalPort, files: FileStore, worksiteId: string, date: string): Promise<IJournalDay> {
  const [row, entries, facts] = await Promise.all([journal.findDay(worksiteId, date), journal.findEntries(worksiteId, date), journal.facts(worksiteId, date)]);
  return {
    worksiteId,
    date,
    weather: row?.weather ?? null,
    badWeatherDay: row?.badWeatherDay ?? false,
    badWeatherReason: row?.badWeatherReason ?? null,
    version: row?.version ?? 0,
    facts,
    entries: await withLinks(files, worksiteId, entries),
    closedAt: row?.closedAt?.toISOString() ?? null,
    closedByLabel: row?.closedByLabel ?? null,
  };
}

@QueryHandler(GetJournalDaysQuery)
export class GetJournalDaysHandler implements IQueryHandler<GetJournalDaysQuery> {
  constructor(@Inject(JOURNAL_PORT) private readonly journal: JournalPort) {}

  async execute({ worksiteId, from, to }: GetJournalDaysQuery): Promise<IJournalDaySummary[]> {
    const days = journalDays(from, to, new Date());
    if (!days) {
      throw new InvalidJournalInputException('from', 'A span of days of the calendar, from before to, 31 at most');
    }
    return this.journal.summaries(worksiteId, days);
  }
}

@QueryHandler(GetJournalDayQuery)
export class GetJournalDayHandler implements IQueryHandler<GetJournalDayQuery> {
  constructor(
    @Inject(JOURNAL_PORT) private readonly journal: JournalPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
  ) {}

  execute({ worksiteId, date }: GetJournalDayQuery): Promise<IJournalDay> {
    // An empty day is an empty page, never a 404; a day still to come, a 400.
    return dayPage(this.journal, this.files, worksiteId, pastOrToday(date, new Date()));
  }
}

@CommandHandler(SetJournalWeatherCommand)
export class SetJournalWeatherHandler implements ICommandHandler<SetJournalWeatherCommand> {
  constructor(
    @Inject(JOURNAL_PORT) private readonly journal: JournalPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
  ) {}

  async execute({ organizationId, worksiteId, date, data }: SetJournalWeatherCommand): Promise<IJournalDay> {
    const day = pastOrToday(date, new Date());
    // A day lost to the weather says why; any other keeps no reason.
    const badWeatherReason = data.badWeatherDay ? reasonOf(data.badWeatherReason, 'badWeatherReason') : null;
    const outcome = await this.journal.setWeather(
      organizationId,
      worksiteId,
      day,
      { weather: data.weather ?? null, badWeatherDay: data.badWeatherDay, badWeatherReason },
      data.version,
    );
    if (outcome === 'closed') {
      throw new JournalDayClosedException();
    }
    if (outcome === 'changed') {
      throw new JournalWeatherChangedException();
    }
    return dayPage(this.journal, this.files, worksiteId, day);
  }
}

/** The note, and whether it was there already under its key — 200 then, rather than 201. */
export interface RecordedJournalEntry {
  entry: IJournalEntry;
  replayed: boolean;
}

/**
 * Takes a note, in the order of docs/19: the replay first, before anything
 * else is looked at; then the day, the time, the task, the photos, the note
 * corrected. Only a malformed request, or a day further than tomorrow, is
 * refused: a wrong clock, a task gone, a closed day — the note is kept.
 */
@CommandHandler(RecordJournalEntryCommand)
export class RecordJournalEntryHandler implements ICommandHandler<RecordJournalEntryCommand> {
  constructor(
    @Inject(JOURNAL_PORT) private readonly journal: JournalPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, worksiteId, userId, date, data }: RecordJournalEntryCommand): Promise<RecordedJournalEntry> {
    const asked = calendarDay(date);
    const photoFileIds = data.photoFileIds ?? [];
    // As sent: the day in the address, before rule 2 brings it back.
    const digest = data.clientId
      ? requestDigest({
          date: asked,
          kind: data.kind,
          text: data.text,
          taskId: data.taskId ?? null,
          photoFileIds,
          correctsEntryId: data.correctsEntryId ?? null,
          notedAt: data.notedAt,
        })
      : null;

    // 1. The replay, before every other check.
    const replay = await this.replayOf(data.clientId ?? null, worksiteId, userId, digest);
    if (replay) {
      return replay;
    }

    // 2. The day: tomorrow is brought back to today; further, refused.
    const receivedAt = new Date();
    const day = writableDay(asked, receivedAt);
    if (!day) {
      throw new JournalDayInFutureException();
    }
    // 3. The time, within the note's day and never after it was received.
    const noted = boundNotedAt(new Date(data.notedAt), day.date, receivedAt);
    // 4. A task that is not the worksite's: the note is kept without it.
    const taskSent = data.taskId ?? null;
    const taskKept = taskSent !== null && (await this.journal.taskOnWorksite(taskSent, worksiteId));
    // 5. The photos: the author's journal photos of this worksite, each on no other note.
    if (new Set(photoFileIds).size !== photoFileIds.length) {
      throw new InvalidJournalInputException('photoFileIds', 'A photo is named twice');
    }
    if (photoFileIds.length > 0) {
      const found = await this.journal.photoFiles(photoFileIds, worksiteId, userId);
      if (found.length !== photoFileIds.length) {
        throw new JournalPhotoGoneException();
      }
      if (found.some((file) => file.taken)) {
        // Sent twice at once: the other request may have taken them, under this very key, since step 1.
        return this.racedOr(data.clientId ?? null, worksiteId, userId, digest, new JournalPhotoTakenException());
      }
    }
    // 6. The note corrected: one of the same worksite and the same day.
    const corrects = data.correctsEntryId ?? null;
    if (corrects !== null && !(await this.journal.entryOnDay(corrects, worksiteId, day.date))) {
      throw new InvalidJournalInputException('correctsEntryId', 'Not a note of this worksite and this day');
    }

    const author = await namedAuthor(this.accounts, userId);
    try {
      // 7. A closed day takes it, marked late.
      const row = await this.journal.createEntry({
        organizationId,
        worksiteId,
        date: day.date,
        kind: data.kind,
        text: data.text,
        taskId: taskKept ? taskSent : null,
        taskDropped: taskSent !== null && !taskKept,
        photoFileIds,
        correctsEntryId: corrects,
        author,
        notedAt: noted.notedAt,
        clockAdjusted: day.adjusted || noted.adjusted,
        receivedAt,
        clientId: data.clientId ?? null,
        requestDigest: digest,
      });
      const [entry] = await withLinks(this.files, worksiteId, [row]);
      return { entry: entry!, replayed: false };
    } catch (error) {
      // Sent twice at once: the other request took it first.
      if (error instanceof JournalClientIdTakenException) {
        return this.racedOr(data.clientId ?? null, worksiteId, userId, digest, error);
      }
      throw error;
    }
  }

  /**
   * A clash after step 1: the same request sent at the same time may have
   * just been recorded — given back then; the refusal otherwise.
   */
  private async racedOr(clientId: string | null, worksiteId: string, userId: string, digest: string | null, refusal: Error): Promise<RecordedJournalEntry> {
    const raced = await this.replayOf(clientId, worksiteId, userId, digest);
    if (raced) {
      return raced;
    }
    throw refusal;
  }

  /**
   * The note already taken under this key: the same request, by the same
   * author, on the same worksite — given back. Any other use of the key, 409.
   */
  private async replayOf(clientId: string | null, worksiteId: string, userId: string, digest: string | null): Promise<RecordedJournalEntry | null> {
    if (clientId === null) {
      return null;
    }
    const found = await this.journal.findByClientId(clientId);
    if (!found) {
      return null;
    }
    if (found.authorId !== userId || found.worksiteId !== worksiteId || found.requestDigest !== digest) {
      throw new JournalClientIdTakenException();
    }
    const [entry] = await withLinks(this.files, worksiteId, [found.entry]);
    return { entry: entry!, replayed: true };
  }
}

/**
 * Withdraws a note, with its reason, before its day is closed: its author,
 * or one who closes days on its worksite. It stays on the page, struck out.
 */
@CommandHandler(WithdrawJournalEntryCommand)
export class WithdrawJournalEntryHandler implements ICommandHandler<WithdrawJournalEntryCommand> {
  constructor(
    @Inject(JOURNAL_PORT) private readonly journal: JournalPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ id, userId, grant, reason }: WithdrawJournalEntryCommand): Promise<IJournalEntry> {
    const facts = await this.journal.entryFacts(id);
    if (!facts) {
      throw new ResourceNotFoundException('JournalEntry', id);
    }
    // Another's note: `journal:close` on its worksite, not merely somewhere.
    if (facts.authorId !== userId && !grantAllows(grant, Permission.JOURNAL_CLOSE, facts.worksiteId)) {
      throw new JournalEntryNotYoursException();
    }
    const said = reasonOf(reason, 'reason');
    this.refuse(facts);
    const by = await namedAuthor(this.accounts, userId);
    const row = await this.journal.withdraw(id, by, said, new Date());
    if (!row) {
      // A withdrawal or a closing came first: say which.
      const now = await this.journal.entryFacts(id);
      if (now) {
        this.refuse(now);
      }
      throw new ResourceNotFoundException('JournalEntry', id);
    }
    const [entry] = await withLinks(this.files, facts.worksiteId, [row]);
    return entry!;
  }

  private refuse(facts: { dayClosed: boolean; withdrawn: boolean }): void {
    if (facts.withdrawn) {
      throw new JournalEntryAlreadyWithdrawnException();
    }
    if (facts.dayClosed) {
      throw new JournalDayClosedException();
    }
  }
}

/** Closes a day, once: from then on, only late notes are added. */
@CommandHandler(CloseJournalDayCommand)
export class CloseJournalDayHandler implements ICommandHandler<CloseJournalDayCommand> {
  constructor(
    @Inject(JOURNAL_PORT) private readonly journal: JournalPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, worksiteId, date, userId }: CloseJournalDayCommand): Promise<IJournalDay> {
    const day = pastOrToday(date, new Date());
    const by = await namedAuthor(this.accounts, userId);
    if (!(await this.journal.close(organizationId, worksiteId, day, by, new Date()))) {
      throw new JournalDayClosedException();
    }
    return dayPage(this.journal, this.files, worksiteId, day);
  }
}

export const JOURNAL_HANDLERS = [
  GetJournalDaysHandler,
  GetJournalDayHandler,
  SetJournalWeatherHandler,
  RecordJournalEntryHandler,
  WithdrawJournalEntryHandler,
  CloseJournalDayHandler,
];
