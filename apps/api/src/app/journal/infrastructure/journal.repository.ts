import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { IJournalDaySummary, IJournalFacts, IJournalWeather, JournalEntryKind, JournalWeather } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { AttendanceRepository } from '../../attendance/infrastructure/repositories/attendance.repository';
import {
  JournalActor,
  JournalDayRow,
  JournalEntryFacts,
  JournalEntryRow,
  JournalPhotoFile,
  JournalPort,
  NewJournalEntry,
} from '../domain/journal.port';
import { JournalClientIdTakenException, JournalPhotoTakenException } from '../domain/journal.exceptions';

const day = (date: string): Date => new Date(`${date}T00:00:00Z`);
const dayOf = (value: Date): string => value.toISOString().slice(0, 10);

const WITH_PARTS = {
  day: { select: { date: true } },
  task: { select: { label: true } },
  photos: { select: { fileId: true }, orderBy: { position: 'asc' } },
} as const satisfies Prisma.JournalEntryInclude;
type EntryWithParts = Prisma.JournalEntryGetPayload<{ include: typeof WITH_PARTS }>;

function toEntry(row: EntryWithParts): JournalEntryRow {
  return {
    id: row.id,
    date: dayOf(row.day.date),
    kind: row.kind as JournalEntryKind,
    text: row.text,
    taskId: row.taskId,
    taskLabel: row.task?.label ?? null,
    taskDropped: row.taskDropped,
    photoFileIds: row.photos.map((photo) => photo.fileId),
    correctsEntryId: row.correctsEntryId,
    authorId: row.authorId,
    authorLabel: row.authorLabel,
    notedAt: row.notedAt.toISOString(),
    clockAdjusted: row.clockAdjusted,
    receivedAt: row.receivedAt.toISOString(),
    late: row.late,
    withdrawnAt: row.withdrawnAt?.toISOString() ?? null,
    withdrawnByLabel: row.withdrawnByLabel,
    withdrawnReason: row.withdrawnReason,
  };
}

/** A unique index met, named by its constraint or its columns, however the driver reports it. */
function clash(error: unknown, ...names: string[]): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false;
  }
  const target = error.meta?.target;
  const said = Array.isArray(target) ? target.join(',') : String(target ?? '');
  return names.some((name) => said.includes(name));
}

@Injectable()
export class JournalRepository implements JournalPort {
  private readonly attendance: AttendanceRepository;

  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {
    // The roll call as its own screen reads it: the same roster, the same rows.
    this.attendance = new AttendanceRepository(prisma);
  }

  async findDay(worksiteId: string, date: string): Promise<JournalDayRow | null> {
    const row = await this.prisma.journalDay.findUnique({ where: { worksiteId_date: { worksiteId, date: day(date) } } });
    return row
      ? {
          id: row.id,
          weather: row.weather as JournalWeather | null,
          badWeatherDay: row.badWeatherDay,
          badWeatherReason: row.badWeatherReason,
          version: row.version,
          closedAt: row.closedAt,
          closedByLabel: row.closedByLabel,
        }
      : null;
  }

  async findEntries(worksiteId: string, date: string): Promise<JournalEntryRow[]> {
    const rows = await this.prisma.journalEntry.findMany({
      where: { worksiteId, day: { date: day(date) } },
      include: WITH_PARTS,
      orderBy: [{ notedAt: 'asc' }, { receivedAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toEntry);
  }

  async findEntry(id: string): Promise<JournalEntryRow | null> {
    const row = await this.prisma.journalEntry.findFirst({ where: { id }, include: WITH_PARTS });
    return row ? toEntry(row) : null;
  }

  async facts(worksiteId: string, date: string): Promise<IJournalFacts> {
    const [roster, rows, equipment, deliveries] = await Promise.all([
      this.attendance.findRoster(worksiteId),
      this.attendance.findDay(worksiteId, date),
      this.prisma.equipmentAssignment.count({ where: { worksiteId, startDate: { lte: day(date) }, endDate: { gte: day(date) } } }),
      this.prisma.delivery.findMany({
        where: { worksiteId, deliveredOn: day(date) },
        select: { id: true, noteNumber: true, purchaseOrder: { select: { number: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    // Counted as the roll call shows the day (`assembleDay`): everyone on the
    // roster, recorded or not, and anyone recorded since taken off it.
    const recorded = new Set(rows.map((row) => row.workerId));
    return {
      present: rows.filter((row) => row.present).length,
      absent: rows.filter((row) => !row.present).length,
      // The lines the foreman still has to tap.
      notRecorded: roster.filter((worker) => !recorded.has(worker.workerId)).length,
      attendanceValidated: rows.some((row) => row.validatedAt !== null),
      equipment,
      deliveries: deliveries.map((delivery) => ({ id: delivery.id, reference: delivery.noteNumber ?? `#${delivery.purchaseOrder.number}` })),
    };
  }

  async summaries(worksiteId: string, days: readonly string[]): Promise<IJournalDaySummary[]> {
    if (days.length === 0) {
      return [];
    }
    const span = { gte: day(days[days.length - 1]!), lte: day(days[0]!) };
    const [rows, entries] = await Promise.all([
      this.prisma.journalDay.findMany({ where: { worksiteId, date: span } }),
      this.prisma.journalEntry.findMany({
        where: { worksiteId, withdrawnAt: null, day: { date: span } },
        select: { kind: true, late: true, day: { select: { date: true } } },
      }),
    ]);
    const byDay = new Map(rows.map((row) => [dayOf(row.date), row]));
    return days.map((date) => {
      const row = byDay.get(date);
      const own = entries.filter((entry) => dayOf(entry.day.date) === date);
      return {
        date,
        weather: (row?.weather as JournalWeather | null | undefined) ?? null,
        badWeatherDay: row?.badWeatherDay ?? false,
        entryCount: own.length,
        incidentCount: own.filter((entry) => entry.kind === JournalEntryKind.INCIDENT).length,
        lateCount: own.filter((entry) => entry.late).length,
        closedAt: row?.closedAt?.toISOString() ?? null,
      };
    });
  }

  async findByClientId(clientId: string) {
    const row = await this.prisma.journalEntry.findFirst({ where: { clientId }, include: WITH_PARTS });
    return row ? { entry: toEntry(row), worksiteId: row.worksiteId, authorId: row.authorId, requestDigest: row.requestDigest } : null;
  }

  async taskOnWorksite(taskId: string, worksiteId: string): Promise<boolean> {
    return (await this.prisma.worksiteTask.count({ where: { id: taskId, worksiteId } })) > 0;
  }

  async entryOnDay(entryId: string, worksiteId: string, date: string): Promise<boolean> {
    return (await this.prisma.journalEntry.count({ where: { id: entryId, worksiteId, day: { date: day(date) } } })) > 0;
  }

  async photoFiles(ids: readonly string[], worksiteId: string, authorId: string): Promise<JournalPhotoFile[]> {
    const rows = await this.prisma.storedFile.findMany({
      where: { id: { in: [...ids] }, worksiteId, kind: 'journal_photo', uploadedById: authorId, worksite: { deletedAt: null } },
      select: { id: true, journalPhoto: { select: { id: true } } },
    });
    return rows.map((row) => ({ id: row.id, taken: row.journalPhoto !== null }));
  }

  async createEntry(entry: NewJournalEntry): Promise<JournalEntryRow> {
    // The day first, on its own: a clash there, two writers at once, must not
    // abort the note's transaction — it finds the other's row instead.
    const written = await this.dayRow(this.prisma, entry.organizationId, entry.worksiteId, entry.date);
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Read again inside: a closing that came meanwhile makes the note late.
        const page = await tx.journalDay.findUniqueOrThrow({ where: { id: written.id } });
        const created = await tx.journalEntry.create({
          data: {
            // The company and the worksite are the day's, never the request's.
            organizationId: page.organizationId,
            worksiteId: page.worksiteId,
            dayId: page.id,
            kind: entry.kind,
            text: entry.text,
            taskId: entry.taskId,
            taskDropped: entry.taskDropped,
            correctsEntryId: entry.correctsEntryId,
            authorId: entry.author.id,
            authorLabel: entry.author.label,
            notedAt: entry.notedAt,
            clockAdjusted: entry.clockAdjusted,
            receivedAt: entry.receivedAt,
            late: page.closedAt !== null,
            clientId: entry.clientId,
            requestDigest: entry.requestDigest,
          },
        });
        if (entry.photoFileIds.length > 0) {
          await tx.journalEntryPhoto.createMany({
            // The note's company, never the request's.
            data: entry.photoFileIds.map((fileId, position) => ({ organizationId: created.organizationId, entryId: created.id, fileId, position })),
          });
        }
        return toEntry(await tx.journalEntry.findUniqueOrThrow({ where: { id: created.id }, include: WITH_PARTS }));
      });
    } catch (error) {
      if (clash(error, 'file_id', 'fileId')) {
        throw new JournalPhotoTakenException();
      }
      if (clash(error, 'client_id', 'clientId')) {
        throw new JournalClientIdTakenException();
      }
      throw error;
    }
  }

  async entryFacts(id: string): Promise<JournalEntryFacts | null> {
    const row = await this.prisma.journalEntry.findFirst({
      where: { id, worksite: { deletedAt: null } },
      select: { worksiteId: true, authorId: true, withdrawnAt: true, day: { select: { closedAt: true } } },
    });
    return row ? { worksiteId: row.worksiteId, authorId: row.authorId, dayClosed: row.day.closedAt !== null, withdrawn: row.withdrawnAt !== null } : null;
  }

  async withdraw(id: string, by: JournalActor, reason: string, at: Date): Promise<JournalEntryRow | null> {
    // On condition, in one statement: a withdrawal or a closing that won the race leaves it as it is.
    const { count } = await this.prisma.journalEntry.updateMany({
      where: { id, withdrawnAt: null, day: { closedAt: null } },
      data: { withdrawnAt: at, withdrawnById: by.id, withdrawnByLabel: by.label, withdrawnReason: reason },
    });
    return count === 1 ? this.findEntry(id) : null;
  }

  async setWeather(organizationId: string, worksiteId: string, date: string, weather: IJournalWeather, version: number): Promise<'done' | 'changed' | 'closed'> {
    const data = { weather: weather.weather, badWeatherDay: weather.badWeatherDay, badWeatherReason: weather.badWeatherReason };
    const existing = await this.prisma.journalDay.findUnique({ where: { worksiteId_date: { worksiteId, date: day(date) } } });
    if (!existing) {
      if (version !== 0) {
        return 'changed';
      }
      try {
        await this.prisma.journalDay.create({ data: { organizationId, worksiteId, date: day(date), ...data, version: 1 } });
        return 'done';
      } catch (error) {
        // Another one wrote the day first: its version is no longer 0.
        if (clash(error, 'worksite_id', 'worksiteId')) {
          return this.setWeather(organizationId, worksiteId, date, weather, version);
        }
        throw error;
      }
    }
    if (existing.closedAt !== null) {
      return 'closed';
    }
    const { count } = await this.prisma.journalDay.updateMany({
      where: { id: existing.id, version, closedAt: null },
      data: { ...data, version: version + 1 },
    });
    if (count === 1) {
      return 'done';
    }
    const now = await this.prisma.journalDay.findUniqueOrThrow({ where: { id: existing.id }, select: { closedAt: true } });
    return now.closedAt !== null ? 'closed' : 'changed';
  }

  async close(organizationId: string, worksiteId: string, date: string, by: JournalActor, at: Date): Promise<boolean> {
    const page = await this.dayRow(this.prisma, organizationId, worksiteId, date);
    const { count } = await this.prisma.journalDay.updateMany({
      where: { id: page.id, closedAt: null },
      data: { closedAt: at, closedById: by.id, closedByLabel: by.label },
    });
    return count === 1;
  }

  /** The day's row, written if it has none — two writers at once find the same one. */
  private async dayRow(db: Pick<TenantPrismaClient, 'journalDay'>, organizationId: string, worksiteId: string, date: string) {
    const where = { worksiteId_date: { worksiteId, date: day(date) } };
    const found = await db.journalDay.findUnique({ where });
    if (found) {
      return found;
    }
    try {
      return await db.journalDay.create({ data: { organizationId, worksiteId, date: day(date) } });
    } catch (error) {
      if (clash(error, 'worksite_id', 'worksiteId')) {
        return db.journalDay.findUniqueOrThrow({ where });
      }
      throw error;
    }
  }
}
