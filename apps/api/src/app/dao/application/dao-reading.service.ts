import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DAO_IMPORT_FAILURES, daoProposalOf, type DaoImportFailure } from '@chantia/shared';
import { TenantContext } from '@shared/tenant';
import { ContractImportGate, isImportBusy } from '../../contract/application/contract-import.gate';
import { planWorkbookImport, sheetsWanted } from '../../contract/domain/contract-import';
import { ContractImportFileException } from '../../contract/domain/contract-import.exceptions';
import { SHEET_READER, SheetReader } from '../../contract/domain/sheet-reader.port';
import { BLOB_STORE, BlobStore } from '../../files/domain/file.ports';
import { answerOfSchedule } from '../domain/dao-excel';
import { DAO_IMPORT_PORT, DAO_IMPORT_QUEUE, DaoImportPort, DaoImportQueue, DaoImportRecord, DaoReadingOutcome } from '../domain/dao-import.port';
import { DAO_READER, DaoReader, DaoReaderFile, DaoReading } from '../domain/dao-reader.port';
import { OFFICE_ARCHIVE_READER, OfficeArchiveReader } from '../domain/office-archive.port';
import { PDF_TEXT_READER, PdfTextReader } from '../domain/pdf-text.port';

/** How often an instance looks for a draft to read. */
export const DAO_READING_TICK_MS = 5_000;

/** The longest a reading may last (provisional), within its 10 min lease: past it, the instance moves on. */
export const DAO_READING_MAX_MS = 8 * 60_000;

/** What a log may say of an error: its kind, never its words — they may quote a tender, or an answer. */
const kindOf = (error: unknown): string => (error instanceof Error ? error.name : typeof error);

/**
 * Reads the drafts in line (docs/29), one at a time in an instance, each in
 * its own company's context: no read or write of it runs unscoped. An Excel
 * is read by the import's own reader, without AI; PDFs alone go to the
 * reader behind `DAO_READER`. What comes back is checked by `daoProposalOf`
 * before it is kept. A reading cut by a server gone is taken up again once
 * its lease runs out; after the last attempt, `failed`.
 */
@Injectable()
export class DaoReadingService {
  private readonly logger = new Logger('DaoReading');
  private reading = false;
  /** `DAO_READING_MAX_MS`, shorter in a test. */
  maxMs = DAO_READING_MAX_MS;

  constructor(
    @Inject(DAO_IMPORT_QUEUE) private readonly queue: DaoImportQueue,
    @Inject(DAO_IMPORT_PORT) private readonly drafts: DaoImportPort,
    @Inject(BLOB_STORE) private readonly blobs: BlobStore,
    @Inject(DAO_READER) private readonly reader: DaoReader,
    @Inject(SHEET_READER) private readonly sheets: SheetReader,
    @Inject(PDF_TEXT_READER) private readonly pdfText: PdfTextReader,
    @Inject(OFFICE_ARCHIVE_READER) private readonly archives: OfficeArchiveReader,
    private readonly gate: ContractImportGate,
    private readonly tenant: TenantContext,
  ) {}

  @Interval(DAO_READING_TICK_MS)
  async tick(): Promise<void> {
    if (this.reading) {
      return;
    }
    this.reading = true;
    try {
      await this.queue.expire();
      const next = await this.queue.claim();
      if (next) {
        await this.tenant.run(() => {
          this.tenant.set(next.organizationId);
          return this.readOne(next.id, next.organizationId, next.lease);
        });
      }
    } catch (error) {
      this.logger.error(`Reading the tender files in line failed: ${kindOf(error)}`);
    } finally {
      this.reading = false;
    }
  }

  /**
   * In the draft's company's context, under its lease: what it keeps names
   * the lease, so a reading whose lease ran out keeps nothing. Left `reading`
   * on an error or past `maxMs`: its lease runs out, and it is tried again.
   */
  async readOne(id: string, organizationId: string, lease: string): Promise<void> {
    const draft = await this.drafts.find(id, null);
    if (!draft || draft.status !== 'reading') {
      return;
    }
    const stop = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), this.maxMs)));
    try {
      const outcome = await Promise.race([this.outcomeOf(draft, organizationId, stop.signal), late]);
      if (outcome === 'late') {
        stop.abort();
        this.logger.warn(`Draft ${id} of ${organizationId}: reading stopped past its time`);
      } else if (!(await this.drafts.finish(id, lease, outcome))) {
        this.logger.warn(`Draft ${id} of ${organizationId}: lease lost, nothing kept`);
      }
    } catch (error) {
      if (isImportBusy(error)) {
        // Not its turn after all: its company keeps its place, and it is taken again.
        await this.drafts.release(id, lease);
        return;
      }
      this.logger.error(`Draft ${id} of ${organizationId} not read: ${kindOf(error)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  private async outcomeOf(draft: DaoImportRecord, organizationId: string, stop: AbortSignal): Promise<DaoReadingOutcome> {
    const files: DaoReaderFile[] = [];
    for (const file of draft.files) {
      stop.throwIfAborted();
      const bytes = await this.blobs.get(file.storageKey, stop);
      if (!bytes) {
        throw new Error('A file of the draft is missing from the store');
      }
      files.push({ file, bytes, text: null });
    }
    const sheet = files.find(({ file }) => file.kind === 'xlsx');
    if (sheet) {
      // Opened by the import's reader only once a bounded process found its parts sound and without macros.
      if (!(await this.archives.workbookChecked(sheet.bytes, stop))) {
        return { failure: DAO_IMPORT_FAILURES.unreadableXlsx };
      }
      return this.checked(draft, await this.schedule(sheet.bytes, sheet.file.id, organizationId), organizationId);
    }
    // Each document's text read in a bounded process of its own before the AI is asked — a PDF by pages, a Word
    // document (.docx or .doc) by parts, never one as the other: one that fails fails the draft, its reason said.
    for (const one of files) {
      stop.throwIfAborted();
      const text = one.file.kind === 'pdf' ? await this.pdfTextOf(one.bytes, stop) : await this.wordTextOf(one.file.kind === 'doc', one.bytes, stop);
      if ('failure' in text) {
        return text;
      }
      one.text = text.pieces;
      one.file.pages = text.pieces.length;
      one.file.truncated = text.truncated;
      await this.drafts.countPages(one.file.id, text.pieces.length, text.truncated);
    }
    return this.checked(draft, await this.reader.read(files, stop), organizationId);
  }

  private async pdfTextOf(bytes: Buffer, stop: AbortSignal): Promise<{ pieces: string[]; truncated: boolean } | { failure: DaoImportFailure }> {
    const text = await this.pdfText.read(bytes, stop);
    if ('failure' in text) {
      return { failure: DAO_IMPORT_FAILURES[text.failure] };
    }
    return text.pages.length === 0 ? { failure: DAO_IMPORT_FAILURES.unreadablePdf } : { pieces: text.pages, truncated: text.truncated };
  }

  private async wordTextOf(legacy: boolean, bytes: Buffer, stop: AbortSignal): Promise<{ pieces: string[]; truncated: boolean } | { failure: DaoImportFailure }> {
    const text = legacy ? await this.archives.legacyDocumentText(bytes, stop) : await this.archives.documentText(bytes, stop);
    if ('failure' in text) {
      return { failure: DAO_IMPORT_FAILURES[text.failure] };
    }
    return text.parts.length === 0 ? { failure: DAO_IMPORT_FAILURES[legacy ? 'unreadableDoc' : 'unreadableDocx'] } : { pieces: text.parts, truncated: text.truncated };
  }

  /** What came back, checked by `daoProposalOf` before it is kept: never as it came. */
  private checked(draft: DaoImportRecord, read: DaoReading, organizationId: string): DaoReadingOutcome {
    if ('failure' in read) {
      return read;
    }
    const checked = daoProposalOf(read.answer, draft.files);
    if ('refused' in checked) {
      // A path such as `items.3.label`: never what it held.
      this.logger.warn(`Draft ${draft.id} of ${organizationId}: answer refused at ${checked.refused}`);
      return { failure: DAO_IMPORT_FAILURES.invalidAnswer };
    }
    return { proposal: checked.proposal };
  }

  /**
   * The .xlsx by the import's own reader and rules, one file at a time in the
   * process as an import's: all its lines, or `unreadableXlsx` — a line it
   * would refuse is not dropped unsaid (provisional).
   */
  private async schedule(bytes: Buffer, fileId: string, organizationId: string): Promise<{ answer: unknown } | { failure: typeof DAO_IMPORT_FAILURES.unreadableXlsx }> {
    try {
      const sheets = await this.gate.alone(organizationId, () => this.sheets.read(bytes, sheetsWanted({})));
      const preview = planWorkbookImport(sheets, {}, new Set(), true);
      return preview.problems.length > 0 || preview.lines.length === 0 ? { failure: DAO_IMPORT_FAILURES.unreadableXlsx } : { answer: answerOfSchedule(preview, fileId) };
    } catch (error) {
      if (error instanceof ContractImportFileException) {
        return { failure: DAO_IMPORT_FAILURES.unreadableXlsx };
      }
      throw error;
    }
  }
}
