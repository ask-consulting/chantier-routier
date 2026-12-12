import { randomUUID } from 'node:crypto';
import { Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  cleanImportedText,
  CONTRACT_IMPORT_LIMITS,
  daoProposalWithoutAmounts,
  DAO_IMPORT_LIMITS,
  DaoImportFileKind,
  DOC_CONTENT_TYPE,
  DOCX_CONTENT_TYPE,
  grantAllowsCompanyWide,
  IAccessGrant,
  IDaoImport,
  IDaoImportSummary,
  IDaoProposal,
  Permission,
  sniffFileType,
  StorageLevel,
} from '@chantia/shared';
import { StorageConfig } from '@config/storage.config';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StorageQuotaExceededException, StorageUnavailableException } from '../../files/domain/file.exceptions';
import { BLOB_STORE, BlobStore, FILE_STORE, FileStore } from '../../files/domain/file.ports';
import { DaoImportAlreadyValidatedException, DaoImportFileException, DaoImportForbiddenException, DaoImportNotFailedException, DaoImportReadAgainSpentException, DaoImportUnderReadingException, DaoImportDraftsFullException } from '../domain/dao-import.exceptions';
import { ContractImportGate } from '../../contract/application/contract-import.gate';
import { DAO_IMPORT_PORT, DaoImportFileRecord, DaoImportPort, DaoImportRecord } from '../domain/dao-import.port';
import { isWordDocument } from '../domain/cfb.cjs';
import { officeArchiveKind } from '../domain/xlsx-archive';
import { daoStorageKey } from '../domain/dao-storage-key';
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

/** A draft deleted for good, its files with it. */
export class DeleteDaoImportCommand {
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
export const authorFilter = (caller: DaoCaller): string | null =>
  grantAllowsCompanyWide(caller.grant, Permission.CONTRACT_MANAGE) ? null : caller.id;

/** A file's name as shown: its last segment, cleaned, bounded — « fichier » when nothing is left. */
function shownName(name: string): string {
  const text = cleanImportedText(name.split(/[\\/]/).pop() ?? '').text.slice(0, DAO_IMPORT_LIMITS.originalName).trim();
  return text || 'fichier';
}

/**
 * By its content, never its name: a PDF by its first bytes, an archive by what
 * its index lists, a Word 97-2003 document by its Compound File's streams.
 * Nothing else.
 */
function kindOf(file: ArrivingFile): { kind: DaoImportFileKind; contentType: string; maxBytes: number } {
  if (sniffFileType(file.bytes) === 'application/pdf') {
    return { kind: 'pdf', contentType: 'application/pdf', maxBytes: DAO_IMPORT_LIMITS.documentBytes };
  }
  const archive = officeArchiveKind(file.bytes);
  if (archive === 'docx') {
    return { kind: 'docx', contentType: DOCX_CONTENT_TYPE, maxBytes: DAO_IMPORT_LIMITS.documentBytes };
  }
  if (archive === 'xlsx') {
    return { kind: 'xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', maxBytes: CONTRACT_IMPORT_LIMITS.fileBytes };
  }
  if (isWordDocument(file.bytes)) {
    return { kind: 'doc', contentType: DOC_CONTENT_TYPE, maxBytes: DAO_IMPORT_LIMITS.documentBytes };
  }
  throw new DaoImportFileException('fileType');
}

const isDocument = (kind: DaoImportFileKind): boolean => kind !== 'xlsx';

function toSummary(record: Omit<DaoImportRecord, 'proposal'>): IDaoImportSummary {
  return {
    id: record.id,
    status: record.status,
    failure: record.failure,
    attempts: record.attempts,
    files: record.files.map(({ id, kind, originalName, size, pages, truncated }) => ({ id, kind, originalName, size, pages, truncated })),
    createdAt: record.createdAt.toISOString(),
    createdBy: { id: record.createdById, name: record.createdByName },
    lot: record.lot,
    worksiteId: record.worksiteId,
    validatedAt: record.validatedAt?.toISOString() ?? null,
    itemCount: record.status === 'ready' ? record.itemCount : null,
  };
}

export function toDraft(record: DaoImportRecord, grant: IAccessGrant, storageAfter: StorageLevel | null = null): IDaoImport {
  const { itemCount: _count, ...summary } = toSummary(record);
  const proposal = record.status === 'ready' ? (record.proposal as IDaoProposal | null) : null;
  return {
    ...summary,
    version: record.version,
    proposal: proposal && !grantAllowsCompanyWide(grant, Permission.BUDGET_READ) ? daoProposalWithoutAmounts(proposal) : proposal,
    storageAfter,
  };
}

/** Where the company's files will stand once this draft, read and not validated yet, brings them its own. */
export async function storageAfterOf(record: DaoImportRecord, files: FileStore): Promise<StorageLevel | null> {
  return record.status === 'ready' && record.validatedAt === null ? files.levelWith(record.files.reduce((total, { size }) => total + size, 0)) : null;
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
   * kept, and a draft not yet opened goes. The store's and the database's
   * time is the server's: `serverSide`, never counted against the sender.
   */
  private async keep(caller: DaoCaller, files: AsyncIterable<ArrivingFile>, { cut, serverSide }: UploadWatch): Promise<IDaoImport> {
    const id = randomUUID();
    const kept: DaoImportFileRecord[] = [];
    const used = await serverSide(() => this.fileStore.spaceUsed());
    const createdByName = await serverSide(() => this.drafts.authorName(caller.id));
    // Its row first, `uploading`, and each file's before its bytes: no object is ever put without a row naming it.
    await serverSide(() => this.drafts.begin({ id, organizationId: caller.organizationId, createdById: caller.id, createdByName }));
    let opening = false;
    try {
      let total = 0;
      for await (const file of files) {
        const { kind, contentType, maxBytes } = kindOf(file);
        const count = kept.filter((other) => isDocument(other.kind) === isDocument(kind)).length + 1;
        if (count > (isDocument(kind) ? DAO_IMPORT_LIMITS.documentFiles : DAO_IMPORT_LIMITS.xlsxFiles)) {
          throw new DaoImportFileException('tooManyFiles');
        }
        total += file.bytes.length;
        if (file.bytes.length > maxBytes || total > DAO_IMPORT_LIMITS.draftBytes) {
          throw new DaoImportFileException('tooLarge');
        }
        if (used.drafts + total > DAO_IMPORT_LIMITS.companyDraftsBytes) {
          throw new DaoImportDraftsFullException();
        }
        if (used.files + used.drafts + total > this.quotaBytes) {
          throw new StorageQuotaExceededException();
        }
        cut.throwIfAborted();
        const fileId = randomUUID();
        const record = { id: fileId, storageKey: daoStorageKey(caller.organizationId, id, fileId, kind), kind, contentType, size: file.bytes.length, originalName: shownName(file.name), pages: null, truncated: false };
        await serverSide(() => this.drafts.addFile(id, record));
        kept.push(record);
        await serverSide(() => this.blobs.put(record.storageKey, file.bytes, contentType));
      }
      // A document at least, PDF or Word: the market sheet is read there. The .xlsx comes with one, never alone.
      if (!kept.some(({ kind }) => isDocument(kind))) {
        throw new DaoImportFileException('noFile');
      }
      cut.throwIfAborted();
      // From here on nothing is taken back: opened, the draft is whole and in line; not opened — past its time — it is the purge's.
      opening = true;
      if (!(await serverSide(() => this.drafts.open(id)))) {
        throw new Error('The draft sent is past its time');
      }
    } catch (error) {
      if (!opening) {
        await this.takeBack(id, kept);
      }
      throw error;
    }
    const opened = await this.drafts.find(id, null);
    if (!opened) {
      throw new Error('The draft sent is no longer there');
    }
    return toDraft(opened, caller.grant);
  }

  /** Its bytes, then its row — left `uploading` should one not go: the daily purge tries again. */
  private async takeBack(id: string, kept: readonly DaoImportFileRecord[]): Promise<void> {
    if (!(await dropped(id, kept.map(({ storageKey }) => storageKey), this.drafts, this.blobs))) {
      // Still `uploading`, seen by no one: the daily purge takes it. The id alone.
      this.logger.warn(`Draft ${id}: left to the purge after the upload failed`);
    }
  }
}

/** The bytes of a draft no one sees, then its row. False when one would not go: the row stays, and names what is left. Never throws. */
async function dropped(id: string, storageKeys: readonly string[], drafts: DaoImportPort, blobs: BlobStore): Promise<boolean> {
  const gone = await Promise.all(storageKeys.map((key) => blobs.delete(key).then(() => true, () => false)));
  return gone.every(Boolean) && drafts.remove(id).then(() => true, () => false);
}

/** Who may send a tender file may have one read again: a reading will cost, once there is AI. */
export const maySend = (grant: IAccessGrant): boolean =>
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

@CommandHandler(DeleteDaoImportCommand)
export class DeleteDaoImportHandler implements ICommandHandler<DeleteDaoImportCommand> {
  private readonly logger = new Logger(DeleteDaoImportHandler.name);

  constructor(
    @Inject(DAO_IMPORT_PORT) private readonly drafts: DaoImportPort,
    @Inject(BLOB_STORE) private readonly blobs: BlobStore,
  ) {}

  /**
   * Out of everyone's reach first, then its bytes, then its row: what would
   * not go is the daily purge's, and the draft is deleted all the same. 404
   * out of reach or deleted already, 409 while it is read or once it made its
   * worksite.
   */
  async execute({ caller, id }: DeleteDaoImportCommand): Promise<void> {
    if (!maySend(caller.grant)) {
      throw new DaoImportForbiddenException();
    }
    const withdrawn = await this.drafts.withdraw(id, authorFilter(caller));
    if (withdrawn === null) {
      throw new ResourceNotFoundException('DaoImport', id);
    }
    if (withdrawn === 'alreadyValidated') {
      throw new DaoImportAlreadyValidatedException();
    }
    if (withdrawn === 'notReady') {
      throw new DaoImportUnderReadingException();
    }
    // What cannot be undone leaves a trace: who, which draft — ids only, never its name nor a file's.
    this.logger.log({ event: 'daoImport.deleted', daoImportId: id, by: caller.id });
    if (!(await dropped(id, withdrawn.storageKeys, this.drafts, this.blobs))) {
      this.logger.warn(`Draft ${id}: deleted, its last files left to the purge`);
    }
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
  constructor(
    @Inject(DAO_IMPORT_PORT) private readonly drafts: DaoImportPort,
    @Inject(FILE_STORE) private readonly files: FileStore,
  ) {}

  /** Out of reach — another's draft, another company's: 404, as an unknown id. */
  async execute({ caller, id }: GetDaoImportQuery): Promise<IDaoImport> {
    const record = await this.drafts.find(id, authorFilter(caller));
    if (!record) {
      throw new ResourceNotFoundException('DaoImport', id);
    }
    return toDraft(record, caller.grant, await storageAfterOf(record, this.files));
  }
}
