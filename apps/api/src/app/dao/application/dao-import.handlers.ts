import { randomUUID } from 'node:crypto';
import { Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  cleanImportedText,
  CONTRACT_IMPORT_LIMITS,
  daoProposalWithoutAmounts,
  DAO_IMPORT_LIMITS,
  grantAllowsCompanyWide,
  IAccessGrant,
  IDaoImport,
  IDaoImportSummary,
  IDaoProposal,
  Permission,
  sniffFileType,
} from '@chantia/shared';
import { StorageConfig } from '@config/storage.config';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StorageQuotaExceededException, StorageUnavailableException } from '../../files/domain/file.exceptions';
import { BLOB_STORE, BlobStore, FILE_STORE, FileStore } from '../../files/domain/file.ports';
import { DaoImportFileException, DaoImportForbiddenException, DaoImportNotFailedException, DaoImportReadAgainSpentException } from '../domain/dao-import.exceptions';
import { ContractImportGate } from '../../contract/application/contract-import.gate';
import { DAO_IMPORT_PORT, DaoImportFileRecord, DaoImportPort, DaoImportRecord } from '../domain/dao-import.port';
import { isWorkbookArchive } from '../domain/xlsx-archive';
import { DaoUploadGate, type UploadLine, type UploadWatch } from './dao-upload.gate';

export interface DaoCaller {
  id: string;
  organizationId: string;
  grant: IAccessGrant;
}

/** A file as it arrives: its name as sent, and its bytes — read one at a time. */
export interface ArrivingFile {
  name: string;
  bytes: Buffer;
}

export class UploadDaoImportCommand {
  /** `files`: read one at a time, so that a single file at most is in memory. `line`: how its request is watched. */
  constructor(
    readonly caller: DaoCaller,
    readonly files: AsyncIterable<ArrivingFile>,
    readonly line: UploadLine = { stop: () => undefined, received: () => 0 },
  ) {}
}

/** « Relire »: a failed draft read again, from its first attempt. */
export class ReadDaoImportAgainCommand {
  constructor(
    readonly caller: DaoCaller,
    readonly id: string,
  ) {}
}

export class ListDaoImportsQuery {
  constructor(readonly caller: DaoCaller) {}
}

export class GetDaoImportQuery {
  constructor(
    readonly caller: DaoCaller,
    readonly id: string,
  ) {}
}

/** Every draft with `contract:manage` on every worksite; else the caller's own only (provisional, docs/29). */
const authorFilter = (caller: DaoCaller): string | null =>
  grantAllowsCompanyWide(caller.grant, Permission.CONTRACT_MANAGE) ? null : caller.id;

/** A file's name as shown: its last segment, cleaned, bounded — « fichier » when nothing is left. */
function shownName(name: string): string {
  const text = cleanImportedText(name.split(/[\\/]/).pop() ?? '').text.slice(0, DAO_IMPORT_LIMITS.originalName).trim();
  return text || 'fichier';
}

/** A PDF by its first bytes; an .xlsx by its name and its zip's index, which lists a workbook's parts. Nothing else. */
function kindOf(file: ArrivingFile): { kind: 'pdf' | 'xlsx'; contentType: string; maxBytes: number } {
  const type = sniffFileType(file.bytes, file.name);
  if (type === 'application/pdf') {
    return { kind: 'pdf', contentType: type, maxBytes: DAO_IMPORT_LIMITS.pdfBytes };
  }
  if (type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' && isWorkbookArchive(file.bytes)) {
    return { kind: 'xlsx', contentType: type, maxBytes: CONTRACT_IMPORT_LIMITS.fileBytes };
  }
  throw new DaoImportFileException('fileType');
}

function toSummary(record: Omit<DaoImportRecord, 'proposal'>): IDaoImportSummary {
  return {
    id: record.id,
    status: record.status,
    failure: record.failure,
    attempts: record.attempts,
    files: record.files.map(({ id, kind, originalName, size, pages }) => ({ id, kind, originalName, size, pages })),
    createdAt: record.createdAt.toISOString(),
    createdBy: { id: record.createdById, name: record.createdByName },
    lot: record.lot,
    worksiteId: record.worksiteId,
    validatedAt: record.validatedAt?.toISOString() ?? null,
    itemCount: record.status === 'ready' ? record.itemCount : null,
  };
}

function toDraft(record: DaoImportRecord, grant: IAccessGrant): IDaoImport {
  const { itemCount: _count, ...summary } = toSummary(record);
  const proposal = record.status === 'ready' ? (record.proposal as IDaoProposal | null) : null;
  return {
    ...summary,
    proposal: proposal && !grantAllowsCompanyWide(grant, Permission.BUDGET_READ) ? daoProposalWithoutAmounts(proposal) : proposal,
  };
}

/**
 * Keeps a tender's files as a new draft, `reading` (docs/29, PR 2): nothing
 * is read yet. Each file is checked by its content, its bytes kept as it
 * arrives; the first refused takes back every byte kept before it.
 */
@CommandHandler(UploadDaoImportCommand)
export class UploadDaoImportHandler implements ICommandHandler<UploadDaoImportCommand> {
  private readonly quotaBytes: number;
  private readonly logger = new Logger(UploadDaoImportHandler.name);

  constructor(
    @Inject(DAO_IMPORT_PORT) private readonly drafts: DaoImportPort,
    @Inject(BLOB_STORE) private readonly blobs: BlobStore,
    @Inject(FILE_STORE) private readonly fileStore: FileStore,
    config: ConfigService,
    private readonly gate: DaoUploadGate,
  ) {
    this.quotaBytes = config.getOrThrow<StorageConfig>('storage').quotaBytes;
  }

  async execute({ caller, files, line }: UploadDaoImportCommand): Promise<IDaoImport> {
    if (!maySend(caller.grant)) {
      throw new DaoImportForbiddenException();
    }
    if (!this.blobs.available) {
      throw new StorageUnavailableException();
    }
    // Past the rights, before a byte of the body is read.
    return this.gate.alone(caller.organizationId, (watch) => this.keep(caller, files, watch), line);
  }

  /**
   * `watch.cut`: the upload was cut, its place given back — nothing more is
   * kept, and a draft made meanwhile goes. The store's and the database's
   * time is the server's: `serverSide`, never counted against the sender.
   */
  private async keep(caller: DaoCaller, files: AsyncIterable<ArrivingFile>, { cut, serverSide }: UploadWatch): Promise<IDaoImport> {
    const id = randomUUID();
    const kept: DaoImportFileRecord[] = [];
    let made = false;
    try {
      const used = await serverSide(async () => (await this.fileStore.usedBytes()) + (await this.drafts.draftBytes()));
      let total = 0;
      for await (const file of files) {
        const { kind, contentType, maxBytes } = kindOf(file);
        const count = kept.filter((other) => other.kind === kind).length + 1;
        if (count > (kind === 'pdf' ? DAO_IMPORT_LIMITS.pdfFiles : DAO_IMPORT_LIMITS.xlsxFiles)) {
          throw new DaoImportFileException('tooManyFiles');
        }
        total += file.bytes.length;
        if (file.bytes.length > maxBytes || total > DAO_IMPORT_LIMITS.draftBytes) {
          throw new DaoImportFileException('tooLarge');
        }
        if (used + total > this.quotaBytes) {
          throw new StorageQuotaExceededException();
        }
        cut.throwIfAborted();
        const fileId = randomUUID();
        const storageKey = `${caller.organizationId}/${id}/${fileId}`;
        // Listed before it is put: a put cut halfway is taken back too.
        kept.push({ id: fileId, storageKey, kind, contentType, size: file.bytes.length, originalName: shownName(file.name), pages: null });
        await serverSide(() => this.blobs.put(storageKey, file.bytes, contentType));
      }
      // A PDF at least: the market sheet is read there. The .xlsx comes with one, never alone.
      if (!kept.some(({ kind }) => kind === 'pdf')) {
        throw new DaoImportFileException('noFile');
      }
      const createdByName = await serverSide(() => this.drafts.authorName(caller.id));
      cut.throwIfAborted();
      const record = await serverSide(() => this.drafts.create({ id, organizationId: caller.organizationId, createdById: caller.id, createdByName }, kept));
      made = true;
      // Cut while it was being written: its place was given back, so it goes.
      cut.throwIfAborted();
      return toDraft(record, caller.grant);
    } catch (error) {
      if (made) {
        try {
          await this.drafts.remove(id);
        } catch {
          // Its row stays, and with it what it points to: a draft never stands without its files. The id alone.
          this.logger.warn(`Draft ${id}: not taken back after the upload failed`);
          throw error;
        }
      }
      // No row, no bytes: an object nothing points to is a leak nobody would find.
      await Promise.all(kept.map(({ storageKey }) => this.blobs.delete(storageKey).catch(() => undefined)));
      throw error;
    }
  }
}

/** Who may send a tender file may have one read again: a reading will cost, once there is AI. */
const maySend = (grant: IAccessGrant): boolean =>
  grantAllowsCompanyWide(grant, Permission.CONTRACT_MANAGE) && grantAllowsCompanyWide(grant, Permission.WORKSITE_MANAGE);

@CommandHandler(ReadDaoImportAgainCommand)
export class ReadDaoImportAgainHandler implements ICommandHandler<ReadDaoImportAgainCommand> {
  constructor(
    @Inject(DAO_IMPORT_PORT) private readonly drafts: DaoImportPort,
    private readonly pace: ContractImportGate,
  ) {}

  /**
   * Back to `reading`, its attempts from 0, at the end of its company's line;
   * 409 unless it `failed` or once read again too often, 404 out of reach,
   * 429 past the pace of imports per account and per company.
   */
  async execute({ caller, id }: ReadDaoImportAgainCommand): Promise<IDaoImport> {
    if (!maySend(caller.grant)) {
      throw new DaoImportForbiddenException();
    }
    this.pace.admit(caller.id, caller.organizationId);
    const record = await this.drafts.readAgain(id, authorFilter(caller));
    if (record === null) {
      throw new ResourceNotFoundException('DaoImport', id);
    }
    if (record === 'notFailed') {
      throw new DaoImportNotFailedException();
    }
    if (record === 'spent') {
      throw new DaoImportReadAgainSpentException();
    }
    return toDraft(record, caller.grant);
  }
}

@QueryHandler(ListDaoImportsQuery)
export class ListDaoImportsHandler implements IQueryHandler<ListDaoImportsQuery> {
  constructor(@Inject(DAO_IMPORT_PORT) private readonly drafts: DaoImportPort) {}

  /** Never a 403: without the right to see every draft, one's own — perhaps none. */
  async execute({ caller }: ListDaoImportsQuery): Promise<IDaoImportSummary[]> {
    return (await this.drafts.list(authorFilter(caller))).map(toSummary);
  }
}

@QueryHandler(GetDaoImportQuery)
export class GetDaoImportHandler implements IQueryHandler<GetDaoImportQuery> {
  constructor(@Inject(DAO_IMPORT_PORT) private readonly drafts: DaoImportPort) {}

  /** Out of reach — another's draft, another company's: 404, as an unknown id. */
  async execute({ caller, id }: GetDaoImportQuery): Promise<IDaoImport> {
    const record = await this.drafts.find(id, authorFilter(caller));
    if (!record) {
      throw new ResourceNotFoundException('DaoImport', id);
    }
    return toDraft(record, caller.grant);
  }
}
