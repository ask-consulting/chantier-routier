import { describe, expect, it, vi } from 'vitest';
import { DAO_IMPORT_FAILURES, type DaoImportFileKind, type IDaoProposal } from '@chantia/shared';
import { TenantContext } from '@shared/tenant/tenant-context';
import { ContractImportGate } from '../../contract/application/contract-import.gate';
import { ContractImportFileException } from '../../contract/domain/contract-import.exceptions';
import type { ImportSheet, SheetReader } from '../../contract/domain/sheet-reader.port';
import type { BlobStore } from '../../files/domain/file.ports';
import type { DaoImportPort, DaoImportQueue, DaoImportRecord, DaoReadingOutcome } from '../domain/dao-import.port';
import type { DaoReader } from '../domain/dao-reader.port';
import type { OfficeArchiveReader } from '../domain/office-archive.port';
import type { PdfTextReader } from '../domain/pdf-text.port';
import { DaoReadingService } from './dao-reading.service';

const ORG = '00000000-0000-4000-8000-000000000001';
const LEASE = '00000000-0000-4000-8000-0000000000aa';

/** A schedule of prices as the import's reader gives one: a header, then lines. */
const schedule = (rows: (string | number)[][]): ImportSheet[] => [
  {
    index: 0,
    name: 'BPU',
    problem: null,
    rows: rows.map((cells, index) => ({
      row: index + 1,
      cells: cells.map((value) => (typeof value === 'number' ? { text: String(value), kind: 'number' as const } : { text: value, kind: 'text' as const })),
    })),
  },
];
const PRICES = schedule([
  ['N°', 'Désignation', 'Unité', 'Quantité', 'Prix unitaire'],
  ['1.1', 'Déblai', 'm3', 1200, 3.5],
]);

function aDraft(kinds: DaoImportFileKind[], status: DaoImportRecord['status'] = 'reading'): DaoImportRecord {
  return {
    id: 'd-1',
    createdById: 'u-1',
    createdByName: 'Amel Test',
    status,
    version: 1,
    validateRequestId: null,
    validateDigest: null,
    failure: null,
    attempts: 1,
    lot: null,
    proposal: null,
    itemCount: null,
    worksiteId: null,
    validatedAt: null,
    createdAt: new Date('2026-12-10T00:00:00Z'),
    files: kinds.map((kind, index) => ({
      id: `f-${index}`,
      storageKey: `${ORG}/d-1/f-${index}`,
      truncated: false,
      kind,
      contentType: kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 4,
      originalName: `f.${kind}`,
      pages: kind === 'pdf' ? 2 : null,
    })),
  };
}

function setUp(
  options: {
    draft?: DaoImportRecord | null;
    reader?: DaoReader;
    sheets?: SheetReader['read'];
    stored?: boolean;
    kept?: boolean;
    claim?: DaoImportQueue['claim'];
    gate?: ContractImportGate;
    pdfText?: PdfTextReader['read'];
    archives?: Partial<OfficeArchiveReader>;
  } = {},
) {
  const tenant = new TenantContext();
  const finished: DaoReadingOutcome[] = [];
  const released: string[] = [];
  const draft = options.draft === undefined ? aDraft(['pdf']) : options.draft;
  const queue: DaoImportQueue = {
    claim: options.claim ?? (async () => null),
    expire: vi.fn(async () => 0),
    abandoned: async () => [],
    drop: async () => undefined,
  };
  const drafts = {
    find: async () => draft,
    finish: async (_id: string, lease: string, outcome: DaoReadingOutcome) => {
      expect(lease).toBe(LEASE);
      finished.push(outcome);
      return options.kept ?? true;
    },
    release: async (_id: string, lease: string) => {
      released.push(lease);
      return true;
    },
    countPages: async () => undefined,
  } as unknown as DaoImportPort;
  const blobs = { get: async () => (options.stored === false ? null : Buffer.from('%PDF')) } as unknown as BlobStore;
  const reader: DaoReader = options.reader ?? { read: async () => ({ failure: DAO_IMPORT_FAILURES.aiDisabled }) };
  const sheets: SheetReader = { read: options.sheets ?? (async () => PRICES) };
  const pdfText: PdfTextReader = { read: options.pdfText ?? (async () => ({ truncated: false, pages: ['page'] })) };
  const archives: OfficeArchiveReader = { documentText: async () => ({ truncated: false, parts: ['part'] }), legacyDocumentText: async () => ({ truncated: false, parts: ['doc part'] }), workbookChecked: async () => true, ...options.archives };
  const service = new DaoReadingService(queue, drafts, blobs, reader, sheets, pdfText, archives, options.gate ?? new ContractImportGate(), tenant);
  return { service, queue, finished, released, tenant, drafts };
}

describe('reading the drafts in line (docs/29)', () => {
  it('reads the text of each document before the reader — a PDF by pages, a Word document by parts, never one as the other', async () => {
    const asked: string[] = [];
    let given: { kind: string; text: unknown; pages: number | null }[] = [];
    const reader: DaoReader = { read: async (files) => ((given = files.map(({ file, text }) => ({ kind: file.kind, text, pages: file.pages }))), { failure: DAO_IMPORT_FAILURES.aiDisabled }) };
    const { service } = setUp({
      draft: aDraft(['pdf', 'docx']),
      reader,
      pdfText: async () => (asked.push('pdf'), { truncated: false, pages: ['one', 'two'] }),
      archives: { documentText: async () => (asked.push('docx'), { truncated: false, parts: ['first part'] }) },
    });
    await service.readOne('d-1', ORG, LEASE);
    expect(asked).toEqual(['pdf', 'docx']);
    expect(given).toEqual([
      { kind: 'pdf', text: ['one', 'two'], pages: 2 },
      { kind: 'docx', text: ['first part'], pages: 1 },
    ]);
  });

  it('keeps whether each document was read only in part, with its count: the reader and the screen are told', async () => {
    let given: { kind: string; truncated: boolean }[] = [];
    const counted: unknown[][] = [];
    const reader: DaoReader = { read: async (files) => ((given = files.map(({ file }) => ({ kind: file.kind, truncated: file.truncated }))), { failure: DAO_IMPORT_FAILURES.aiDisabled }) };
    const { service, drafts } = setUp({
      draft: aDraft(['pdf', 'docx', 'doc']),
      reader,
      pdfText: async () => ({ truncated: true, pages: ['one'] }),
      archives: { documentText: async () => ({ truncated: false, parts: ['a', 'b'] }), legacyDocumentText: async () => ({ truncated: true, parts: ['c'] }) },
    });
    drafts.countPages = async (...args: unknown[]) => void counted.push(args);
    await service.readOne('d-1', ORG, LEASE);
    expect(given).toEqual([
      { kind: 'pdf', truncated: true },
      { kind: 'docx', truncated: false },
      { kind: 'doc', truncated: true },
    ]);
    expect(counted).toEqual([
      ['f-0', 1, true],
      ['f-1', 2, false],
      ['f-2', 1, true],
    ]);
  });

  it('reads a Word 97-2003 document by its own reader, by parts, never as another kind', async () => {
    let given: { kind: string; text: unknown; pages: unknown }[] = [];
    const reader: DaoReader = { read: async (files) => ((given = files.map(({ file, text }) => ({ kind: file.kind, text, pages: file.pages }))), { failure: DAO_IMPORT_FAILURES.aiDisabled }) };
    const asked: string[] = [];
    const { service, finished } = setUp({
      draft: aDraft(['doc']),
      reader,
      pdfText: async () => (asked.push('pdf'), { truncated: false, pages: ['x'] }),
      archives: { documentText: async () => (asked.push('docx'), { truncated: false, parts: ['x'] }), legacyDocumentText: async () => (asked.push('doc'), { truncated: false, parts: ['first', 'second'] }) },
    });
    await service.readOne('d-1', ORG, LEASE);
    expect(asked).toEqual(['doc']);
    expect(given).toEqual([{ kind: 'doc', text: ['first', 'second'], pages: 2 }]);
    expect(finished).toEqual([{ failure: DAO_IMPORT_FAILURES.aiDisabled }]);
  });

  it('fails a draft whose Word 97-2003 document gives no text or does not open: its own reason, the reader never asked', async () => {
    let asked = 0;
    const reader: DaoReader = { read: async () => ((asked += 1), { failure: DAO_IMPORT_FAILURES.aiDisabled }) };
    const empty = setUp({ draft: aDraft(['doc']), reader, archives: { legacyDocumentText: async () => ({ truncated: false, parts: [] }) } });
    const broken = setUp({ draft: aDraft(['doc']), reader, archives: { legacyDocumentText: async () => ({ failure: 'unreadableDoc' }) } });
    await empty.service.readOne('d-1', ORG, LEASE);
    await broken.service.readOne('d-1', ORG, LEASE);
    expect([empty.finished, broken.finished]).toEqual([[{ failure: DAO_IMPORT_FAILURES.unreadableDoc }], [{ failure: DAO_IMPORT_FAILURES.unreadableDoc }]]);
    expect(asked).toBe(0);
  });

  it('fails a draft whose Word document or workbook does not open: its reason said, the reader never asked', async () => {
    let asked = false;
    const reader: DaoReader = { read: async () => ((asked = true), { failure: DAO_IMPORT_FAILURES.aiDisabled }) };
    const word = setUp({ draft: aDraft(['docx']), reader, archives: { documentText: async () => ({ failure: 'unreadableDocx' }) } });
    await word.service.readOne('d-1', ORG, LEASE);
    const sheet = setUp({ draft: aDraft(['pdf', 'xlsx']), reader, archives: { workbookChecked: async () => false } });
    await sheet.service.readOne('d-1', ORG, LEASE);
    expect([word.finished, sheet.finished]).toEqual([[{ failure: DAO_IMPORT_FAILURES.unreadableDocx }], [{ failure: DAO_IMPORT_FAILURES.unreadableXlsx }]]);
    expect(asked).toBe(false);
  });

  it('reads a draft taken from the line in its own company’s context, under its lease', async () => {
    let askedIn: string | null = null;
    const { service, tenant, finished, queue } = setUp({
      claim: async () => ({ id: 'd-1', organizationId: ORG, lease: LEASE }),
      reader: { read: async () => ((askedIn = tenant.current()), { failure: DAO_IMPORT_FAILURES.aiDisabled }) },
    });
    await service.tick();
    expect(queue.expire).toHaveBeenCalled();
    expect(askedIn).toBe(ORG);
    expect(finished).toEqual([{ failure: DAO_IMPORT_FAILURES.aiDisabled }]);
  });

  it('reads one draft at a time in an instance, and goes on after a line it could not read', async () => {
    let free!: () => void;
    const claim = vi
      .fn<DaoImportQueue['claim']>()
      .mockImplementationOnce(() => new Promise((resolve) => (free = () => resolve(null))))
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValue(null);
    const { service } = setUp({ claim });
    const first = service.tick();
    await service.tick();
    expect(claim).toHaveBeenCalledTimes(1);
    free();
    await first;
    await service.tick();
    await service.tick();
    expect(claim).toHaveBeenCalledTimes(3);
  });

  it('leaves a draft gone or no longer reading as it is', async () => {
    for (const draft of [null, aDraft(['pdf'], 'ready')]) {
      const { service, finished } = setUp({ draft });
      await service.readOne('d-1', ORG, LEASE);
      expect(finished).toEqual([]);
    }
  });

  it('reads the Excel without AI, and keeps what daoProposalOf kept', async () => {
    const { service, finished } = setUp({ draft: aDraft(['pdf', 'xlsx']) });
    await service.readOne('d-1', ORG, LEASE);
    const [outcome] = finished as [{ proposal: IDaoProposal }];
    expect(outcome.proposal.items.map(({ number, unitPrice }) => ({ number, unitPrice }))).toEqual([{ number: '1.1', unitPrice: 3500 }]);
  });

  it('fails a workbook it cannot read, or with a line it would refuse, as unreadableXlsx', async () => {
    const refused = setUp({ draft: aDraft(['pdf', 'xlsx']), sheets: async () => Promise.reject(new ContractImportFileException('tooLarge')) });
    await refused.service.readOne('d-1', ORG, LEASE);
    const empty = setUp({ draft: aDraft(['pdf', 'xlsx']), sheets: async () => schedule([['N°', 'Désignation', 'Unité', 'Quantité', 'Prix unitaire']]) });
    await empty.service.readOne('d-1', ORG, LEASE);
    expect([...refused.finished, ...empty.finished]).toEqual([{ failure: DAO_IMPORT_FAILURES.unreadableXlsx }, { failure: DAO_IMPORT_FAILURES.unreadableXlsx }]);
  });

  it('gives a draft back to the line, its attempt not counted, while the import’s reader is busy', async () => {
    const gate = new ContractImportGate();
    let done!: () => void;
    const busy = gate.alone('another-company', () => new Promise<void>((resolve) => (done = resolve)));
    const { service, finished, released } = setUp({ draft: aDraft(['pdf', 'xlsx']), gate });
    await service.readOne('d-1', ORG, LEASE);
    done();
    await busy;
    expect(finished).toEqual([]);
    expect(released).toEqual([LEASE]);
  });

  it('never keeps an answer as it came: one daoProposalOf refuses is invalidAnswer', async () => {
    const { service, finished } = setUp({ reader: { read: async () => ({ answer: { items: 'not a list' } }) } });
    await service.readOne('d-1', ORG, LEASE);
    expect(finished).toEqual([{ failure: DAO_IMPORT_FAILURES.invalidAnswer }]);
  });

  it('keeps nothing when a file is missing from the store: the draft waits for its lease', async () => {
    const { service, finished } = setUp({ stored: false });
    await service.readOne('d-1', ORG, LEASE);
    expect(finished).toEqual([]);
  });

  it('says nothing more when its lease was lost: another reading decides', async () => {
    const { service, finished } = setUp({ kept: false });
    await expect(service.readOne('d-1', ORG, LEASE)).resolves.toBeUndefined();
    expect(finished).toHaveLength(1);
  });

  it('stops a reading past its time, tells the reader, and keeps nothing', async () => {
    let stop: AbortSignal | undefined;
    const { service, finished } = setUp({ reader: { read: (_files, signal) => ((stop = signal), new Promise(() => undefined)) } });
    service.maxMs = 10;
    await service.readOne('d-1', ORG, LEASE);
    expect(stop?.aborted).toBe(true);
    expect(finished).toEqual([]);
  });
});
