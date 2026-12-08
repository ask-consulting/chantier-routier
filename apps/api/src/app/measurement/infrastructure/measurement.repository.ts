import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  IMeasurementLine,
  IMeasurementStatement,
  keepsAtLeastNothing,
  lineNeedsNote,
  MeasurementStatus,
  nextPeriodStart,
  earliestPeriodEnd,
  proposedQuantity,
  SignatureMode,
  visibleStatuses,
} from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import {
  InvalidPeriodEndException,
  MeasurementBelowZeroException,
  MeasurementNoteRequiredException,
  MeasurementStatementOpenException,
  MeasurementStatusException,
} from '../domain/measurement.exceptions';
import { MeasurementPort, OfflineSignatureData, Writer } from '../domain/measurement.port';

type TenantTransaction = Parameters<Parameters<TenantPrismaClient['$transaction']>[0]>[0];
type Db = TenantPrismaClient | TenantTransaction;
type StatementRow = Prisma.MeasurementStatementGetPayload<object>;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const day = (value: Date): string => value.toISOString().slice(0, 10);
const asDate = (value: string): Date => new Date(`${value}T00:00:00.000Z`);
const isRealDay = (value: string): boolean => DAY.test(value) && !Number.isNaN(asDate(value).getTime()) && day(asDate(value)) === value;
const toThousandths = (value: number): number => Math.round(value * 1000);

/**
 * Locks the worksite, first in the order of every statement write: numbers,
 * periods and what the statements keep together are decided under it. No key
 * update: inserts elsewhere that only reference the worksite go on, while a
 * quantity write — which holds it shared — waits, so the proposals read here
 * cannot move meanwhile. Raw SQL escapes the tenant filter: the company is
 * named here. Null when there is no such live worksite.
 */
async function lockWorksite(
  tx: TenantTransaction,
  organizationId: string,
  worksiteId: string,
): Promise<{ startsOn: string | null } | null> {
  const [site] = await tx.$queryRaw<{ starts_on: string | null }[]>`SELECT "planned_start_date"::date::text AS "starts_on" FROM "public"."worksites" WHERE "id" = ${worksiteId}::uuid AND "organization_id" = ${organizationId}::uuid AND "deleted_at" IS NULL FOR NO KEY UPDATE`;
  return site ? { startsOn: site.starts_on } : null;
}

/** Locks the statement, after its worksite. The company is named here too. */
async function lockStatement(tx: TenantTransaction, organizationId: string, id: string): Promise<void> {
  await tx.$queryRaw`SELECT 1 FROM "public"."measurement_statements" WHERE "id" = ${id}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
}

/** Per item: done to the period's end, and kept by the signed statements. */
interface Standing {
  done: number;
  kept: number;
}

async function standings(db: Db, worksiteId: string, periodEnd: Date): Promise<Map<string, Standing>> {
  const [byShare, kept] = await Promise.all([
    db.quantityEntry.groupBy({
      by: ['taskContractItemId'],
      // The schedule's items only: a task's own quantity (origin `task`, docs/27) is never billed.
      where: { worksiteId, doneOn: { lte: periodEnd }, share: { contractItem: { origin: { not: 'task' } } } },
      _sum: { quantity: true },
    }),
    db.measurementLine.groupBy({
      by: ['contractItemId'],
      where: { statement: { worksiteId, status: MeasurementStatus.SIGNED } },
      _sum: { quantity: true },
    }),
  ]);
  const shares = byShare.length
    ? await db.taskContractItem.findMany({
        where: { id: { in: byShare.map((sum) => sum.taskContractItemId) } },
        select: { id: true, contractItemId: true },
      })
    : [];
  const itemOf = new Map(shares.map((share) => [share.id, share.contractItemId]));
  const result = new Map<string, Standing>();
  const at = (itemId: string): Standing => {
    const standing = result.get(itemId) ?? { done: 0, kept: 0 };
    result.set(itemId, standing);
    return standing;
  };
  for (const sum of byShare) {
    const itemId = itemOf.get(sum.taskContractItemId);
    if (itemId) {
      const standing = at(itemId);
      standing.done = (toThousandths(standing.done) + toThousandths(sum._sum.quantity?.toNumber() ?? 0)) / 1000;
    }
  }
  for (const sum of kept) {
    at(sum.contractItemId).kept = sum._sum.quantity?.toNumber() ?? 0;
  }
  return result;
}

const proposalOf = (standing: Standing | undefined): number => proposedQuantity(standing?.done ?? 0, standing?.kept ?? 0);

/** A line as a draft would keep it: its adjustment, or the proposal. */
interface DraftLine {
  contractItemId: string;
  proposedQuantity: number;
  quantity: number;
  note: string | null;
}

/** The lines of a draft: every item with something proposed, and every adjusted one. */
async function draftLines(db: Db, row: StatementRow): Promise<DraftLine[]> {
  const [standing, adjusted] = await Promise.all([
    standings(db, row.worksiteId, row.periodEnd),
    db.measurementLine.findMany({ where: { statementId: row.id } }),
  ]);
  const byItem = new Map(adjusted.map((line) => [line.contractItemId, line]));
  const itemIds = new Set([...byItem.keys()]);
  for (const [itemId, value] of standing) {
    if (toThousandths(proposalOf(value)) !== 0) {
      itemIds.add(itemId);
    }
  }
  return [...itemIds].map((contractItemId) => {
    const line = byItem.get(contractItemId);
    const proposed = proposalOf(standing.get(contractItemId));
    return {
      contractItemId,
      proposedQuantity: proposed,
      quantity: line ? line.quantity.toNumber() : proposed,
      note: line?.note ?? null,
    };
  });
}

/** The words of the items a statement keeps — those only, never a price. */
/** A line as the company reads it: the proposal always there. */
type CompanyLine = IMeasurementLine & { proposedQuantity: number };

async function withItems(db: Db, lines: readonly DraftLine[]): Promise<CompanyLine[]> {
  if (lines.length === 0) {
    return [];
  }
  const items = await db.contractItem.findMany({
    where: { id: { in: lines.map((line) => line.contractItemId) } },
    select: { id: true, number: true, label: true, unit: true, position: true },
  });
  const byId = new Map(items.map((item) => [item.id, item]));
  return lines
    .filter((line) => byId.has(line.contractItemId))
    .map((line) => {
      const item = byId.get(line.contractItemId)!;
      return { ...line, number: item.number, label: item.label, unit: item.unit, position: item.position };
    })
    .sort((a, b) => a.position - b.position || a.number.localeCompare(b.number, 'fr', { numeric: true }))
    .map(({ position: _position, ...line }) => line);
}

function toStatement(row: StatementRow, lines?: IMeasurementLine[]): IMeasurementStatement {
  return {
    id: row.id,
    worksiteId: row.worksiteId,
    number: row.number,
    periodStart: day(row.periodStart),
    periodEnd: day(row.periodEnd),
    status: row.status as MeasurementStatus,
    version: row.version,
    createdByLabel: row.createdByLabel,
    submittedAt: row.submittedAt?.toISOString() ?? null,
    signedAt: row.signedAt?.toISOString() ?? null,
    signatureMode: (row.signatureMode as SignatureMode | null) ?? null,
    signerName: row.signatureMode === SignatureMode.OFFLINE ? row.signerName : row.signedByLabel,
    signatureReason: row.signatureReason,
    recordedByLabel: row.signatureMode === SignatureMode.OFFLINE ? row.signedByLabel : null,
    returnReason: row.returnReason,
    returnedByLabel: row.returnerLabel,
    returnedByEngineer: row.engineerReturn,
    ...(lines ? { lines } : {}),
  };
}

@Injectable()
export class MeasurementRepository implements MeasurementPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async list(worksiteId: string, statuses: readonly MeasurementStatus[]): Promise<IMeasurementStatement[]> {
    const rows = await this.prisma.measurementStatement.findMany({
      where: { worksiteId, status: { in: [...statuses] } },
      orderBy: { number: 'desc' },
    });
    return rows.map((row) => toStatement(row));
  }

  async find(id: string, statuses: readonly MeasurementStatus[]): Promise<IMeasurementStatement | null> {
    const row = await this.prisma.measurementStatement.findFirst({ where: { id, status: { in: [...statuses] } } });
    return row ? this.read(this.prisma, row) : null;
  }

  private async read(db: Db, row: StatementRow): Promise<IMeasurementStatement> {
    const lines =
      row.status === MeasurementStatus.DRAFT
        ? await draftLines(db, row)
        : (await db.measurementLine.findMany({ where: { statementId: row.id } })).map((line) => ({
            contractItemId: line.contractItemId,
            proposedQuantity: line.proposedQuantity.toNumber(),
            quantity: line.quantity.toNumber(),
            note: line.note,
          }));
    return toStatement(row, await withItems(db, lines));
  }

  async create(organizationId: string, worksiteId: string, periodEnd: string, writer: Writer): Promise<IMeasurementStatement> {
    return this.prisma.$transaction(async (tx) => {
      const site = await lockWorksite(tx, organizationId, worksiteId);
      if (!site) {
        throw new ResourceNotFoundException('Worksite', worksiteId);
      }
      if (await tx.measurementStatement.findFirst({ where: { worksiteId, status: { not: MeasurementStatus.SIGNED } } })) {
        throw new MeasurementStatementOpenException();
      }
      const last = await tx.measurementStatement.findFirst({ where: { worksiteId }, orderBy: { number: 'desc' } });
      const firstEntry = last
        ? null
        : await tx.quantityEntry.findFirst({ where: { worksiteId }, orderBy: { doneOn: 'asc' }, select: { doneOn: true } });
      const periodStart = nextPeriodStart(last ? day(last.periodEnd) : null, {
        worksiteStart: site.startsOn,
        firstEntry: firstEntry ? day(firstEntry.doneOn) : null,
        periodEnd,
      });
      const tomorrow = day(new Date(Date.now() + DAY_MS));
      // Not before the worksite starts — nor, with no start, before 2000: a
      // year the database cannot hold is a refusal, never a failure.
      if (
        !isRealDay(periodEnd) ||
        periodEnd < earliestPeriodEnd(site.startsOn) ||
        periodEnd < periodStart ||
        periodEnd > tomorrow
      ) {
        throw new InvalidPeriodEndException(periodStart);
      }
      const row = await tx.measurementStatement.create({
        data: {
          organizationId,
          worksiteId,
          number: (last?.number ?? 0) + 1,
          periodStart: asDate(periodStart),
          periodEnd: asDate(periodEnd),
          createdById: writer.id,
          createdByLabel: writer.label,
        },
      });
      return this.read(tx, row);
    });
  }

  /**
   * Opens a write on a statement: its worksite locked, then itself; the
   * version the caller read, and a status the write fits, checked under them.
   * A statement the caller does not read (`visible`) is not found: an
   * outside party learns nothing of a draft.
   */
  private async write<T>(
    organizationId: string,
    id: string,
    version: number,
    status: MeasurementStatus,
    change: (tx: TenantTransaction, row: StatementRow) => Promise<T>,
    visible: readonly MeasurementStatus[] = visibleStatuses(false),
  ): Promise<T> {
    const known = await this.prisma.measurementStatement.findFirst({ where: { id }, select: { worksiteId: true } });
    if (!known) {
      throw new ResourceNotFoundException('MeasurementStatement', id);
    }
    return this.prisma.$transaction(async (tx) => {
      if (!(await lockWorksite(tx, organizationId, known.worksiteId))) {
        throw new ResourceNotFoundException('MeasurementStatement', id);
      }
      await lockStatement(tx, organizationId, id);
      const row = await tx.measurementStatement.findFirst({ where: { id } });
      if (!row || !visible.includes(row.status as MeasurementStatus)) {
        throw new ResourceNotFoundException('MeasurementStatement', id);
      }
      if (row.version !== version) {
        throw new StaleEditException('MeasurementStatement');
      }
      if (row.status !== status) {
        throw new MeasurementStatusException(row.status);
      }
      return change(tx, row);
    });
  }

  private bump(tx: TenantTransaction, id: string, data: Prisma.MeasurementStatementUpdateInput = {}): Promise<StatementRow> {
    return tx.measurementStatement.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
  }

  adjustLine(
    organizationId: string,
    id: string,
    contractItemId: string,
    data: { version: number; quantity: number; note: string | null },
  ): Promise<IMeasurementStatement> {
    return this.write(organizationId, id, data.version, MeasurementStatus.DRAFT, async (tx, row) => {
      const item = await tx.contractItem.findFirst({
        where: { id: contractItemId, worksiteId: row.worksiteId, deletedAt: null, origin: { not: 'task' } },
        select: { number: true },
      });
      if (!item) {
        throw new ResourceNotFoundException('ContractItem', contractItemId);
      }
      const standing = (await standings(tx, row.worksiteId, row.periodEnd)).get(contractItemId);
      const proposed = proposalOf(standing);
      if (lineNeedsNote(data.quantity, proposed) && data.note === null) {
        throw new MeasurementNoteRequiredException(item.number);
      }
      if (!keepsAtLeastNothing(standing?.kept ?? 0, data.quantity)) {
        throw new MeasurementBelowZeroException(item.number);
      }
      await tx.measurementLine.upsert({
        where: { statementId_contractItemId: { statementId: id, contractItemId } },
        create: { organizationId, statementId: id, contractItemId, proposedQuantity: proposed, quantity: data.quantity, note: data.note },
        update: { proposedQuantity: proposed, quantity: data.quantity, note: data.note },
      });
      return this.read(tx, await this.bump(tx, id));
    });
  }

  resetLine(organizationId: string, id: string, contractItemId: string, version: number): Promise<IMeasurementStatement> {
    return this.write(organizationId, id, version, MeasurementStatus.DRAFT, async (tx) => {
      await tx.measurementLine.deleteMany({ where: { statementId: id, contractItemId } });
      return this.read(tx, await this.bump(tx, id));
    });
  }

  async deleteDraft(organizationId: string, id: string, version: number): Promise<void> {
    await this.write(organizationId, id, version, MeasurementStatus.DRAFT, async (tx) => {
      await tx.measurementStatement.delete({ where: { id } });
    });
  }

  /**
   * Submitted: every line is stored with the proposal of this moment, and the
   * company can no longer change it. Refused while a line parts from its
   * proposal, or deducts, without saying why — an unadjusted negative
   * proposal included — or would keep less than nothing of an item.
   */
  submit(organizationId: string, id: string, version: number): Promise<IMeasurementStatement> {
    return this.write(organizationId, id, version, MeasurementStatus.DRAFT, async (tx, row) => {
      const lines = await withItems(tx, await draftLines(tx, row));
      const standing = await standings(tx, row.worksiteId, row.periodEnd);
      for (const line of lines) {
        if (lineNeedsNote(line.quantity, line.proposedQuantity) && line.note === null) {
          throw new MeasurementNoteRequiredException(line.number);
        }
        if (!keepsAtLeastNothing(standing.get(line.contractItemId)?.kept ?? 0, line.quantity)) {
          throw new MeasurementBelowZeroException(line.number);
        }
      }
      await tx.measurementLine.deleteMany({ where: { statementId: id } });
      await tx.measurementLine.createMany({
        data: lines.map((line) => ({
          organizationId,
          statementId: id,
          contractItemId: line.contractItemId,
          proposedQuantity: line.proposedQuantity,
          quantity: line.quantity,
          note: line.note,
        })),
      });
      return this.read(tx, await this.bump(tx, id, { status: MeasurementStatus.SUBMITTED, submittedAt: new Date() }));
    });
  }

  /**
   * Back to draft, with the reason and who sent it back: the adjusted lines
   * stay, the others follow the entries again.
   */
  takeBack(
    organizationId: string,
    id: string,
    version: number,
    data: { reason: string; returner: Writer; byEngineer: boolean },
  ): Promise<IMeasurementStatement> {
    return this.write(organizationId, id, version, MeasurementStatus.SUBMITTED, async (tx) => {
      await tx.measurementLine.deleteMany({ where: { statementId: id, note: null } });
      return this.read(
        tx,
        await this.bump(tx, id, {
          status: MeasurementStatus.DRAFT,
          submittedAt: null,
          returnReason: data.reason,
          returnerId: data.returner.id,
          returnerLabel: data.returner.label,
          engineerReturn: data.byEngineer,
        }),
      );
    }, visibleStatuses(data.byEngineer));
  }

  signExternal(organizationId: string, id: string, version: number, signer: Writer): Promise<IMeasurementStatement> {
    return this.write(organizationId, id, version, MeasurementStatus.SUBMITTED, async (tx) =>
      this.read(
        tx,
        await this.bump(tx, id, {
          status: MeasurementStatus.SIGNED,
          signedAt: new Date(),
          signatureMode: SignatureMode.EXTERNAL,
          signedById: signer.id,
          signedByLabel: signer.label,
        }),
      ),
      visibleStatuses(true),
    );
  }

  signOffline(
    organizationId: string,
    id: string,
    version: number,
    recorder: Writer,
    data: OfflineSignatureData,
  ): Promise<IMeasurementStatement> {
    return this.write(organizationId, id, version, MeasurementStatus.SUBMITTED, async (tx) =>
      this.read(
        tx,
        await this.bump(tx, id, {
          status: MeasurementStatus.SIGNED,
          signedAt: new Date(),
          signatureMode: SignatureMode.OFFLINE,
          signedById: recorder.id,
          signedByLabel: recorder.label,
          signerName: data.signerName,
          signatureReason: data.reason,
        }),
      ),
    );
  }
}
