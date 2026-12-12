import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DAO_IMPORT_LIMITS, type DaoImportFailure, type DaoImportStatus, type IDaoProposal } from '@chantia/shared';
import { TENANT_PRISMA, TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { type TenantTransaction, writeContractItems } from '../../contract/infrastructure/contract.repository';
import { writeContractAmount, writeContractFacts } from '../../contract/infrastructure/worksite-contract.repository';
import { validationClash } from './validation-clash';
import { type DaoValidationState, validationVerdict } from '../domain/dao-validation';
import { DaoImportFileRecord, DaoImportPort, DaoValidationOutcome, DaoValidationWrite, DaoImportRecord, DaoProposalRefusal, DaoReadingOutcome } from '../domain/dao-import.port';

/** `ck_dao_imports_created_by_name`. */
const AUTHOR_NAME_MAX = 200;

/** A worksite, its sheet and up to 2 000 lines written one by one: as an import's. */
const VALIDATION_MS = 20_000;

/** The newest drafts listed: older ones wait for the purge. */
const LIST_MAX = 200;

const FILES = {
  orderBy: { createdAt: 'asc' },
  select: { id: true, storageKey: true, kind: true, contentType: true, size: true, originalName: true, pages: true, truncated: true },
} as const;

type Row = Prisma.DaoImportGetPayload<{ include: { files: typeof FILES } }>;

function toRecord(row: Row): DaoImportRecord;
function toRecord(row: Omit<Row, 'proposal'>): Omit<DaoImportRecord, 'proposal'>;
function toRecord(row: Omit<Row, 'proposal'> & { proposal?: Row['proposal'] }): Omit<DaoImportRecord, 'proposal'> & { proposal?: unknown } {
  return {
    id: row.id,
    createdById: row.createdById,
    createdByName: row.createdByName,
    status: row.status as DaoImportStatus,
    failure: row.failure as DaoImportFailure | null,
    attempts: row.attempts,
    lot: row.lot,
    ...('proposal' in row ? { proposal: row.proposal } : {}),
    itemCount: row.itemCount,
    worksiteId: row.worksiteId,
    validatedAt: row.validatedAt,
    version: row.version,
    validateRequestId: row.validateRequestId,
    validateDigest: row.validateDigest,
    createdAt: row.createdAt,
    files: row.files.map((file) => ({ ...file, kind: file.kind as DaoImportFileRecord['kind'] })),
  };
}

@Injectable()
export class DaoImportRepository implements DaoImportPort {
  constructor(@Inject(TENANT_PRISMA) private readonly prisma: TenantPrismaClient) {}

  async authorName(userId: string): Promise<string> {
    const user = await this.prisma.user.findFirst({ where: { id: userId }, select: { person: { select: { firstName: true, lastName: true } } } });
    // The caller always has an account; a dash rather than an id, should it go meanwhile.
    const name = user ? `${user.person.firstName} ${user.person.lastName}`.trim() : '';
    return (name || '—').slice(0, AUTHOR_NAME_MAX);
  }

  async begin(draft: { id: string; organizationId: string; createdById: string; createdByName: string }): Promise<void> {
    await this.prisma.daoImport.create({ data: { ...draft, status: 'uploading' } });
  }

  async addFile(draftId: string, file: DaoImportFileRecord): Promise<void> {
    // A file's company is its draft's: the composite key sets it, never the caller.
    await this.prisma.daoImport.update({ where: { id: draftId, status: 'uploading', claimedAt: null }, data: { files: { create: file } } });
  }

  async open(id: string): Promise<boolean> {
    // One statement, and never past the upload's time: a draft the purge may take is never opened.
    // Nor one ever taken to be read: it is being deleted, its bytes going.
    const { count } = await this.prisma.daoImport.updateMany({
      where: { id, status: 'uploading', claimedAt: null, createdAt: { gt: new Date(Date.now() - DAO_IMPORT_LIMITS.uploadMaxMs) } },
      data: { status: 'reading', queuedAt: new Date() },
    });
    return count === 1;
  }

  async list(createdById: string | null): Promise<Omit<DaoImportRecord, 'proposal'>[]> {
    const rows = await this.prisma.daoImport.findMany({
      omit: { proposal: true },
      where: { status: { not: 'uploading' }, ...(createdById === null ? {} : { createdById }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: LIST_MAX,
      include: { files: FILES },
    });
    return rows.map((row) => toRecord(row));
  }

  async find(id: string, createdById: string | null): Promise<DaoImportRecord | null> {
    // A draft being sent is no one's to see yet.
    const row = await this.prisma.daoImport.findFirst({ where: { id, status: { not: 'uploading' }, ...(createdById === null ? {} : { createdById }) }, include: { files: FILES } });
    return row ? toRecord(row) : null;
  }

  async putProposal(id: string, createdById: string | null, version: number, proposal: IDaoProposal): Promise<DaoImportRecord | DaoProposalRefusal | null> {
    const author = createdById === null ? {} : { createdById };
    // One statement: a reading, a validation or another change in between makes it write nothing.
    const { count } = await this.prisma.daoImport.updateMany({
      where: { id, ...author, status: 'ready', worksiteId: null, version },
      data: { proposal: proposal as unknown as Prisma.InputJsonValue, itemCount: proposal.items.length, version: { increment: 1 } },
    });
    const found = await this.find(id, createdById);
    if (count === 1 || found === null) {
      return found;
    }
    // Validated first: a draft that made its worksite says so, whatever else.
    if (found.worksiteId !== null) {
      return 'alreadyValidated';
    }
    return found.status === 'ready' ? 'stale' : 'notReady';
  }

  async withdraw(id: string, createdById: string | null): Promise<{ storageKeys: string[] } | 'notReady' | 'alreadyValidated' | null> {
    const author = createdById === null ? {} : { createdById };
    // One statement: it waits for a validation under way, then finds the worksite it made, and writes nothing.
    const { count } = await this.prisma.daoImport.updateMany({
      where: { id, ...author, status: { in: ['ready', 'failed'] }, worksiteId: null },
      // `claimedAt` stays, as every draft read has one: what tells it from a draft being sent.
      data: { status: 'uploading', failure: null, proposal: Prisma.DbNull, itemCount: null },
    });
    if (count === 1) {
      const files = await this.prisma.daoImportFile.findMany({ where: { daoImportId: id }, select: { storageKey: true } });
      return { storageKeys: files.map(({ storageKey }) => storageKey) };
    }
    const found = await this.find(id, createdById);
    if (found === null) {
      return null;
    }
    return found.worksiteId === null ? 'notReady' : 'alreadyValidated';
  }

  async remove(id: string): Promise<void> {
    // Only one being sent or withdrawn: an opened draft is whole, and never taken back.
    await this.prisma.daoImport.deleteMany({ where: { id, status: 'uploading' } });
  }

  async finish(id: string, lease: string, outcome: DaoReadingOutcome): Promise<boolean> {
    const data =
      'proposal' in outcome
        ? { status: 'ready', proposal: outcome.proposal as unknown as Prisma.InputJsonValue, itemCount: outcome.proposal.items.length }
        : { status: 'failed', failure: outcome.failure };
    const { count } = await this.prisma.daoImport.updateMany({ where: { id, status: 'reading', leaseId: lease }, data: { ...data, leaseUntil: null, leaseId: null } });
    return count === 1;
  }

  async release(id: string, lease: string): Promise<boolean> {
    // `claimedAt` stays: its company waits a turn, so one whose Excel finds the gate taken never holds the others back.
    const { count } = await this.prisma.daoImport.updateMany({
      where: { id, status: 'reading', leaseId: lease, attempts: { gt: 0 } },
      data: { attempts: { decrement: 1 }, leaseUntil: null, leaseId: null },
    });
    return count === 1;
  }

  async readAgain(id: string, createdById: string | null): Promise<DaoImportRecord | 'notFailed' | 'spent' | null> {
    const author = createdById === null ? {} : { createdById };
    const { count } = await this.prisma.daoImport.updateMany({
      where: { id, status: 'failed', readAgains: { lt: DAO_IMPORT_LIMITS.readAgains }, ...author },
      data: { status: 'reading', failure: null, attempts: 0, leaseUntil: null, leaseId: null, queuedAt: new Date(), readAgains: { increment: 1 } },
    });
    const found = await this.find(id, createdById);
    if (count === 1 || !found) {
      return found;
    }
    return found.status === 'failed' ? 'spent' : 'notFailed';
  }

  async countPages(fileId: string, pages: number, truncated: boolean): Promise<void> {
    await this.prisma.daoImportFile.updateMany({ where: { id: fileId, kind: { in: ['pdf', 'docx', 'doc'] } }, data: { pages, truncated } });
  }

  async validate(v: DaoValidationWrite): Promise<DaoValidationOutcome | null> {
    try {
      return await this.prisma.$transaction((tx) => this.made(tx, v), { timeout: VALIDATION_MS });
    } catch (error) {
      // The two unique indexes the transaction may meet, by name: a validation's key, a worksite's code.
      const clash = validationClash(error);
      if (clash) {
        return { refused: clash };
      }
      throw error;
    }
  }

  private async made(tx: TenantTransaction, v: DaoValidationWrite): Promise<DaoValidationOutcome | null> {
    const { organizationId, userId, plan } = v;
    // The draft first, held to the end: a second validation waits, then reads the first's.
    const [state] = await tx.$queryRaw<(DaoValidationState & { createdById: string | null })[]>`SELECT "status", "worksite_id"::text AS "worksiteId", "version", "validate_request_id"::text AS "validateRequestId", "validate_digest" AS "validateDigest", "created_by_id"::text AS "createdById" FROM "public"."dao_imports" WHERE "id" = ${v.id}::uuid AND "organization_id" = ${organizationId}::uuid FOR UPDATE`;
    // `uploading`: deleted while this waited, as unknown as it now is.
    if (!state || state.status === 'uploading' || (v.createdById !== null && state.createdById !== v.createdById)) {
      return null;
    }
    const verdict = validationVerdict(state, v);
    if (!('go' in verdict)) {
      return verdict;
    }
    if (v.worksite.clientId !== null && (await tx.client.count({ where: { id: v.worksite.clientId, deletedAt: null } })) === 0) {
      return { refused: 'unknownClient' };
    }
    const { id: worksiteId } = await tx.worksite.create({
      data: { organizationId, code: v.worksite.code, name: v.worksite.name, clientId: v.worksite.clientId },
      select: { id: true },
    });
    // Its files become the worksite's, under the same keys: no byte copied, none counted twice.
    const files = await tx.daoImportFile.findMany({ where: { daoImportId: v.id }, select: { id: true, storageKey: true, contentType: true, size: true, originalName: true } });
    const attached = new Map(files.map((file) => [file.id, randomUUID()]));
    await tx.storedFile.createMany({
      data: files.map((file) => ({
        id: attached.get(file.id)!,
        organizationId,
        worksiteId,
        storageKey: file.storageKey,
        kind: 'dao_document',
        contentType: file.contentType,
        size: file.size,
        originalName: file.originalName,
        uploadedById: userId,
      })),
    });
    const facts = await writeContractFacts(tx, organizationId, userId, worksiteId, plan.facts, undefined);
    if (facts.outcome !== 'created') {
      throw new Error(`A new worksite's sheet was not created: ${facts.outcome}`);
    }
    if (plan.amountExclTax !== null) {
      const { amountUpdatedAt } = await tx.worksiteContract.findUniqueOrThrow({ where: { worksiteId }, select: { amountUpdatedAt: true } });
      const amount = await writeContractAmount(tx, organizationId, worksiteId, plan.amountExclTax, amountUpdatedAt.toISOString());
      if (amount.outcome !== 'written') {
        throw new Error(`A new worksite's amount was not written: ${amount.outcome}`);
      }
    }
    await tx.worksiteContractSource.createMany({
      data: plan.sources.map((source) => ({ worksiteId, organizationId, field: source.field, fileId: attached.get(source.draftFileId)!, page: source.page })),
    });
    await writeContractItems(tx, organizationId, worksiteId, plan.lines, plan.sections);
    await tx.daoImport.update({
      where: { id: v.id },
      data: { worksiteId, validatedById: userId, validatedAt: new Date(), validateRequestId: v.requestId, validateDigest: v.digest },
    });
    return { worksiteId };
  }
}
