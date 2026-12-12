import { compoundFile, wordDocument } from '../domain/cfb-fixtures';
import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { baseGrant, DAO_IMPORT_ERRORS, DAO_IMPORT_LIMITS, UserRole, type IAccessGrant, type IDaoProposal } from '@chantia/shared';
import { StorageQuotaExceededException } from '../../files/domain/file.exceptions';
import type { BlobStore, FileStore } from '../../files/domain/file.ports';
import { DaoImportAlreadyValidatedException, DaoImportFileException, DaoImportForbiddenException, DaoImportNotFailedException, DaoImportReadAgainSpentException, DaoImportUnderReadingException } from '../domain/dao-import.exceptions';
import { ContractImportGate, IMPORT_RATE } from '../../contract/application/contract-import.gate';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import type { DaoImportFileRecord, DaoImportPort, DaoImportRecord } from '../domain/dao-import.port';
import { randomBytes } from 'node:crypto';
import { strToU8, zipSync } from 'fflate';
import { DaoUploadGate } from './dao-upload.gate';
import { ArrivingFile, DeleteDaoImportCommand, DeleteDaoImportHandler, GetDaoImportHandler, GetDaoImportQuery, ListDaoImportsHandler, ListDaoImportsQuery, ReadDaoImportAgainCommand, ReadDaoImportAgainHandler, UploadDaoImportCommand, UploadDaoImportHandler } from './dao-import.handlers';

const ORG = '00000000-0000-4000-8000-000000000001';
const ADMIN = { id: 'u-admin', organizationId: ORG, grant: baseGrant(UserRole.ADMIN, 'all') };
/** A site manager on one worksite: no draft but their own, no amount. */
const ONE_SITE: IAccessGrant = baseGrant(UserRole.SITE_MANAGER, ['ws-1']);

const pdf = (size = 16) => {
  const bytes = Buffer.alloc(size);
  bytes.write('%PDF-1.7');
  return bytes;
};
/** A workbook as Excel writes one, as far as the upload looks: its parts, and a sheet. */
const workbook = (sheet: Uint8Array = strToU8('<worksheet/>')) =>
  Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'xl/workbook.xml': strToU8('<workbook/>'), 'xl/worksheets/sheet1.xml': sheet }));
const xlsx = () => workbook();
/** A Word document, as far as the upload looks: its parts. */
const docx = () => Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8('<w:document/>') }));
/** An old binary Word file: its compound-file signature. */
/** A Compound File's signature and nothing it can trust after. */
const signatureOnly = () => Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(56)]);

async function* arriving(files: ArrivingFile[]): AsyncGenerator<ArrivingFile> {
  yield* files;
}

const STORE = { levelWith: async () => 'ok' } as unknown as FileStore;

function setUp(options: { usedBytes?: number; draftsBytes?: number; quotaBytes?: number; createFails?: boolean; openLate?: boolean; gate?: DaoUploadGate; putWaits?: Promise<void>; createWaits?: Promise<void>; deleteFails?: boolean; removeFails?: boolean } = {}) {
  const blobs = new Map<string, number>();
  const deleted: string[] = [];
  const created: DaoImportRecord[] = [];
  /** Drafts `uploading`: a row before any byte. */
  const sending = new Map<string, { id: string; organizationId: string; createdById: string; createdByName: string; files: DaoImportFileRecord[] }>();
  const store: BlobStore = {
    available: true,
    put: async (key, bytes) => {
      await options.putWaits;
      blobs.set(key, bytes.length);
    },
    delete: async (key) => {
      if (options.deleteFails) {
        throw new Error('store unavailable');
      }
      deleted.push(key);
      blobs.delete(key);
    },
    signedUrl: async () => '',
    get: async () => null,
  };
  const drafts: DaoImportPort = {
    validate: async () => null,
    authorName: async () => 'Amel Test',
    putProposal: async () => null,
    withdraw: async () => null,
    begin: async (draft) => void sending.set(draft.id, { ...draft, files: [] }),
    addFile: async (id, file) => void sending.get(id)!.files.push(file),
    open: async (id) => {
      if (options.createFails) {
        throw new Error('database unavailable');
      }
      await options.createWaits;
      if (options.openLate) {
        return false;
      }
      const { files, ...draft } = sending.get(id)!;
      sending.delete(id);
      const record: DaoImportRecord = {
        ...draft,
        status: 'reading',
        version: 1,
        validateRequestId: null,
        validateDigest: null,
        failure: null,
        attempts: 0,
        lot: null,
        proposal: null,
        itemCount: null,
        worksiteId: null,
        validatedAt: null,
        createdAt: new Date('2099-01-01T00:00:00Z'),
        files,
      };
      created.push(record);
      return true;
    },
    list: async () => created,
    find: async (id) => created.find((record) => record.id === id) ?? null,
    remove: async (id) => {
      if (options.removeFails) {
        throw new Error('database unavailable');
      }
      sending.delete(id);
      const at = created.findIndex((record) => record.id === id);
      if (at >= 0) {
        created.splice(at, 1);
      }
    },
    finish: async () => true,
    countPages: async () => undefined,
    release: async () => true,
    readAgain: async (id) => {
      const record = created.find((draft) => draft.id === id);
      if (!record) {
        return null;
      }
      if (record.status !== 'failed') {
        return 'notFailed';
      }
      return Object.assign(record, { status: 'reading' as const, failure: null, attempts: 0 });
    },
  };
  const fileStore = { spaceUsed: async () => ({ files: options.usedBytes ?? 0, drafts: options.draftsBytes ?? 0 }) } as FileStore;
  const config = { getOrThrow: () => ({ quotaBytes: options.quotaBytes ?? 1024 * 1024 * 1024 }) };
  const handler = new UploadDaoImportHandler(drafts, store, fileStore, config as never, options.gate ?? new DaoUploadGate());
  return { handler, blobs, deleted, created, sending, drafts };
}

describe('sending a tender file (docs/29)', () => {
  it('keeps each file under org / organization / dao / draft / file and its type, its name cleaned, and the draft reading', async () => {
    const { handler, blobs } = setUp();
    const draft = await handler.execute(
      new UploadDaoImportCommand(ADMIN, arriving([{ name: `C:\\dossier\\dao${String.fromCodePoint(0x202e)}fdp.pdf`, bytes: pdf() }, { name: 'bordereau.xlsx', bytes: xlsx() }])),
    );
    expect(draft).toMatchObject({ status: 'reading', failure: null, proposal: null, createdBy: { id: 'u-admin', name: 'Amel Test' } });
    expect(draft.files.map(({ kind, originalName, pages }) => ({ kind, originalName, pages }))).toEqual([
      { kind: 'pdf', originalName: 'daofdp.pdf', pages: null },
      { kind: 'xlsx', originalName: 'bordereau.xlsx', pages: null },
    ]);
    expect([...blobs.keys()]).toEqual(draft.files.map((file) => `org/${ORG}/dao/${draft.id}/${file.id}.${file.kind}`));
  });

  it('takes a Word document by its content, alone or with others', async () => {
    const { handler, blobs } = setUp();
    const alone = await handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'cps.docx', bytes: docx() }])));
    expect(alone.files.map(({ kind }) => kind)).toEqual(['docx']);
    const mixed = await handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'avis.pdf', bytes: pdf() }, { name: 'reglement', bytes: docx() }, { name: 'bpu.xlsx', bytes: xlsx() }])));
    expect(mixed.files.map(({ kind }) => kind)).toEqual(['pdf', 'docx', 'xlsx']);
    expect(blobs.size).toBe(4);
  });

  it('takes a Word 97-2003 document by its content, as a document: kept, its key ending with .doc', async () => {
    const { handler, blobs } = setUp();
    const draft = await handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'CPS.DOC', bytes: wordDocument() }, { name: 'rc', bytes: wordDocument({ flags: 0 }) }])));
    expect(draft.files.map(({ kind, pages }) => ({ kind, pages }))).toEqual([
      { kind: 'doc', pages: null },
      { kind: 'doc', pages: null },
    ]);
    expect([...blobs.keys()].every((key) => key.endsWith('.doc'))).toBe(true);
    const sixth = await handler
      .execute(new UploadDaoImportCommand(ADMIN, arriving([...Array.from({ length: 5 }, (_, index) => ({ name: `${index}.pdf`, bytes: pdf() })), { name: 'cps.doc', bytes: wordDocument() }])))
      .catch((error: unknown) => error);
    expect((sixth as DaoImportFileException).problem).toBe('tooManyFiles');
  });

  it('needs contract:manage and worksite:manage on every worksite, before anything is kept', async () => {
    const { handler, blobs } = setUp();
    const caller = { ...ADMIN, grant: baseGrant(UserRole.ADMIN, ['ws-1']) };
    await expect(handler.execute(new UploadDaoImportCommand(caller, arriving([{ name: 'a.pdf', bytes: pdf() }])))).rejects.toBeInstanceOf(DaoImportForbiddenException);
    expect(blobs.size).toBe(0);
  });

  it.each([
    ['another type, whatever its name', [{ name: 'a.pdf', bytes: pdf() }, { name: 'b.pdf', bytes: Buffer.from('MZ not a pdf') }], 'fileType'],
    ['a second spreadsheet', [{ name: 'a.xlsx', bytes: xlsx() }, { name: 'b.xlsx', bytes: xlsx() }], 'tooManyFiles'],
    ['a spreadsheet past the import’s bytes', [{ name: 'a.pdf', bytes: pdf() }, { name: 'b.xlsx', bytes: workbook(randomBytes(2 * 1024 * 1024 + 1)) }], 'tooLarge'],
    ['a sixth PDF', Array.from({ length: DAO_IMPORT_LIMITS.pdfFiles + 1 }, (_, index) => ({ name: `${index}.pdf`, bytes: pdf() })), 'tooManyFiles'],
    ['no file at all', [], 'noFile'],
    ['another archive named .xlsx', [{ name: 'a.pdf', bytes: pdf() }, { name: 'b.xlsx', bytes: Buffer.from(zipSync({ 'b.txt': new Uint8Array(1) })) }], 'fileType'],
    ['a spreadsheet without a PDF', [{ name: 'bordereau.xlsx', bytes: xlsx() }], 'noFile'],
    ['a Compound File’s signature and nothing after', [{ name: 'a.pdf', bytes: pdf() }, { name: 'cps.doc', bytes: signatureOnly() }], 'fileType'],
    ['a workbook of 97-2003 named .doc', [{ name: 'a.pdf', bytes: pdf() }, { name: 'cps.doc', bytes: compoundFile([{ name: 'Workbook', data: Buffer.alloc(4096) }]) }], 'fileType'],
    ['a .doc with macros', [{ name: 'a.pdf', bytes: pdf() }, { name: 'cps.doc', bytes: wordDocument({ more: [{ name: 'Macros', children: [] }] }) }], 'fileType'],
    ['a .doc behind a password', [{ name: 'a.pdf', bytes: pdf() }, { name: 'cps.doc', bytes: wordDocument({ flags: 0x0200 | 0x0100 }) }], 'fileType'],
    ['another archive named .docx', [{ name: 'a.pdf', bytes: pdf() }, { name: 'cps.docx', bytes: Buffer.from(zipSync({ 'b.txt': new Uint8Array(1) })) }], 'fileType'],
    [
      'an archive both workbook and document',
      [{ name: 'a.pdf', bytes: pdf() }, { name: 'cps.docx', bytes: Buffer.from(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'xl/workbook.xml': strToU8('<workbook/>'), 'word/document.xml': strToU8('<w:document/>') })) }],
      'fileType',
    ],
    ['a sixth document, PDF and Word together', [...Array.from({ length: 3 }, (_, index) => ({ name: `${index}.pdf`, bytes: pdf() })), ...Array.from({ length: 3 }, (_, index) => ({ name: `${index}.docx`, bytes: docx() }))], 'tooManyFiles'],
  ])('refuses %s, and takes back every byte kept before', async (_case, files, problem) => {
    const { handler, blobs, deleted, created } = setUp();
    const refusal = await handler.execute(new UploadDaoImportCommand(ADMIN, arriving(files as ArrivingFile[]))).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(DaoImportFileException);
    expect((refusal as DaoImportFileException).problem).toBe(problem);
    expect(blobs.size).toBe(0);
    // What was kept before the refusal is taken back: every file but the refused one, or all of them when none is.
    expect(deleted.length).toBe(problem === 'noFile' ? files.length : files.length - 1);
    expect(created).toEqual([]);
  });

  it('refuses what the company’s space does not hold, and keeps none of it', async () => {
    const { handler, blobs } = setUp({ usedBytes: 100, quotaBytes: 120 });
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'a.pdf', bytes: pdf(16) }, { name: 'b.pdf', bytes: pdf(16) }])))).rejects.toBeInstanceOf(
      StorageQuotaExceededException,
    );
    expect(blobs.size).toBe(0);
  });

  it('refuses what the company’s drafts have no room for, whatever its space holds, and keeps none of it', async () => {
    const two = [{ name: 'a.pdf', bytes: pdf(16) }, { name: 'b.pdf', bytes: pdf(16) }];
    const size = two.reduce((sum, { bytes }) => sum + bytes.length, 0);
    const past = setUp({ draftsBytes: DAO_IMPORT_LIMITS.companyDraftsBytes - size + 1 });
    await expect(past.handler.execute(new UploadDaoImportCommand(ADMIN, arriving(two)))).rejects.toMatchObject({ kind: 'conflict', fieldErrors: [{ field: 'files', code: DAO_IMPORT_ERRORS.draftsFull }] });
    expect([past.blobs.size, past.created.length, past.sending.size]).toEqual([0, 0, 0]);

    // To the byte; and the files of the worksites take nothing of the drafts' own room.
    const fits = setUp({ draftsBytes: DAO_IMPORT_LIMITS.companyDraftsBytes - size, usedBytes: DAO_IMPORT_LIMITS.companyDraftsBytes });
    await expect(fits.handler.execute(new UploadDaoImportCommand(ADMIN, arriving(two)))).resolves.toMatchObject({ status: 'reading' });
  });

  it('has room for several drafts of the largest size', () => {
    expect(DAO_IMPORT_LIMITS.companyDraftsBytes).toBeGreaterThanOrEqual(3 * DAO_IMPORT_LIMITS.draftBytes);
  });

  it('takes nothing back once the draft is being opened: an opening that fails, or comes past its time, leaves it whole to the purge', async () => {
    for (const option of [{ createFails: true }, { openLate: true }]) {
      const { handler, blobs, sending } = setUp(option);
      await expect(handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'a.pdf', bytes: pdf() }])))).rejects.toThrow();
      expect(blobs.size).toBe(1);
      expect([...sending.values()].map(({ files }) => files.map(({ storageKey }) => storageKey))).toEqual([[...blobs.keys()]]);
    }
  });
});

describe('reading the drafts (docs/29)', () => {
  const proposal: IDaoProposal = {
    lots: [],
    facts: {},
    amountExclTax: { value: 79_767_500, source: null },
    sections: [],
    items: [{ section: null, number: '1', label: 'Déblai', unit: 'm³', contractQuantity: 2, unitPrice: 12_500, source: null }],
    printedTotals: { exclTax: null, vat: null, inclTax: null },
  };

  async function readyDraft() {
    const setup = setUp();
    await setup.handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'a.pdf', bytes: pdf() }])));
    Object.assign(setup.created[0], { id: 'd', status: 'ready', proposal, itemCount: proposal.items.length });
    return setup;
  }

  it('lists summaries — never a proposal, the count of its lines once ready', async () => {
    const { drafts } = await readyDraft();
    const [summary] = await new ListDaoImportsHandler(drafts).execute(new ListDaoImportsQuery(ADMIN));
    expect(summary).not.toHaveProperty('proposal');
    expect(summary.itemCount).toBe(1);
  });

  it('lists every draft with contract:manage on every worksite, else one’s own only', async () => {
    const asked: (string | null)[] = [];
    const drafts = { list: async (by: string | null) => (asked.push(by), []) } as unknown as DaoImportPort;
    await new ListDaoImportsHandler(drafts).execute(new ListDaoImportsQuery(ADMIN));
    await new ListDaoImportsHandler(drafts).execute(new ListDaoImportsQuery({ ...ADMIN, id: 'u-site', grant: ONE_SITE }));
    expect(asked).toEqual([null, 'u-site']);
  });

  it('gives the amounts under budget:read on every worksite, and leaves them out otherwise — never a zero', async () => {
    const { drafts } = await readyDraft();
    const full = await new GetDaoImportHandler(drafts, STORE).execute(new GetDaoImportQuery(ADMIN, 'd'));
    expect(full.proposal).toEqual(proposal);
    const hidden = await new GetDaoImportHandler(drafts, STORE).execute(new GetDaoImportQuery({ ...ADMIN, grant: ONE_SITE }, 'd'));
    expect(hidden.proposal).not.toHaveProperty('amountExclTax');
    expect(hidden.proposal).not.toHaveProperty('printedTotals');
    expect(hidden.proposal?.items[0]).not.toHaveProperty('unitPrice');
    expect(JSON.stringify(hidden)).not.toContain('12500');
  });

  it('says of each document whether it was read in part, a draft as its summary', async () => {
    const { drafts, created } = await readyDraft();
    Object.assign(created[0]!.files[0]!, { pages: 600, truncated: true });
    const draft = await new GetDaoImportHandler(drafts, STORE).execute(new GetDaoImportQuery(ADMIN, 'd'));
    const [summary] = await new ListDaoImportsHandler(drafts).execute(new ListDaoImportsQuery(ADMIN));
    expect([draft.files, summary!.files].map((files) => files.map(({ pages, truncated }) => ({ pages, truncated })))).toEqual([
      [{ pages: 600, truncated: true }],
      [{ pages: 600, truncated: true }],
    ]);
  });

  it('answers 404 on a draft out of reach', async () => {
    const drafts = { find: async () => null } as unknown as DaoImportPort;
    await expect(new GetDaoImportHandler(drafts, STORE).execute(new GetDaoImportQuery(ADMIN, 'd'))).rejects.toMatchObject({ kind: 'not-found' });
  });
});

describe('one upload at a time per company, two in all', () => {
  /** An upload that waits on its files until let go. */
  function held() {
    let go!: () => void;
    const until = new Promise<void>((resolve) => (go = resolve));
    async function* files(): AsyncGenerator<ArrivingFile> {
      await until;
      yield { name: 'a.pdf', bytes: pdf() };
    }
    return { files: files(), go };
  }
  const of = (organizationId: string) => ({ ...ADMIN, organizationId });

  it('tells a second upload of the company to come back, 429, without reading its body, then lets it in', async () => {
    const gate = new DaoUploadGate();
    const { handler, blobs } = setUp({ gate });
    const first = held();
    const under = handler.execute(new UploadDaoImportCommand(ADMIN, first.files));
    let read = false;
    async function* second(): AsyncGenerator<ArrivingFile> {
      read = true;
      yield { name: 'b.pdf', bytes: pdf() };
    }
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, second()))).rejects.toMatchObject({
      status: 429,
      response: { errors: [{ field: 'files', code: 'daoImport.errors.busy' }] },
    });
    expect(read).toBe(false);
    first.go();
    await under;
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, second()))).resolves.toMatchObject({ status: 'reading' });
    expect(blobs.size).toBe(2);
  });

  it('turns a third company away while two upload, and frees the place of one that failed', async () => {
    const gate = new DaoUploadGate();
    const { handler } = setUp({ gate });
    const [a, b] = [held(), held()];
    const underA = handler.execute(new UploadDaoImportCommand(of('org-a'), a.files));
    const underB = handler.execute(new UploadDaoImportCommand(of('org-b'), b.files));
    await expect(handler.execute(new UploadDaoImportCommand(of('org-c'), arriving([{ name: 'c.pdf', bytes: pdf() }])))).rejects.toMatchObject({ status: 429 });
    async function* broken(): AsyncGenerator<ArrivingFile> {
      yield { name: 'x.html', bytes: Buffer.from('<html>') };
    }
    a.go();
    b.go();
    await Promise.all([underA, underB]);
    await expect(handler.execute(new UploadDaoImportCommand(of('org-c'), broken()))).rejects.toBeInstanceOf(DaoImportFileException);
    await expect(handler.execute(new UploadDaoImportCommand(of('org-c'), arriving([{ name: 'c.pdf', bytes: pdf() }])))).resolves.toMatchObject({ status: 'reading' });
  });
});

describe('an upload past its time', () => {
  /** A body that sends one file, then nothing — until its connection is cut, as `request.raw.destroy()` does. */
  function endless() {
    let cut!: (error: Error) => void;
    const cutting = new Promise<never>((_, reject) => (cut = reject));
    async function* files(): AsyncGenerator<ArrivingFile> {
      yield { name: 'a.pdf', bytes: pdf() };
      await cutting;
    }
    return { files: files(), stop: () => cut(new Error('aborted')) };
  }

  it('is cut, takes back what it kept, and gives its place back', async () => {
    const { handler, blobs, deleted } = setUp({ gate: new DaoUploadGate({ idleMs: 30, minBytes: 1, maxMs: 1_000 }) });
    const body = endless();
    let stopped = false;
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, body.files, { stop: () => ((stopped = true), body.stop()), received: () => 0 }))).rejects.toThrow();
    expect(stopped).toBe(true);
    await vi.waitFor(() => expect(deleted).toHaveLength(1));
    expect(blobs.size).toBe(0);
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'b.pdf', bytes: pdf() }])))).resolves.toMatchObject({ status: 'reading' });
  });

  it('gives its place back even when cutting it ends nothing', async () => {
    const { handler } = setUp({ gate: new DaoUploadGate({ idleMs: 30, minBytes: 1, maxMs: 1_000 }) });
    async function* never(): AsyncGenerator<ArrivingFile> {
      await new Promise(() => undefined);
      yield { name: 'never.pdf', bytes: pdf() };
    }
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, never()))).rejects.toThrow();
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'b.pdf', bytes: pdf() }])))).resolves.toMatchObject({ status: 'reading' });
  });

  it('lets a slow line through while its bytes keep coming, and cuts it past the longest an upload may last', async () => {
    let bytes = 0;
    const flowing = setInterval(() => (bytes += 1_000), 10);
    try {
      const { handler } = setUp({ gate: new DaoUploadGate({ idleMs: 50, minBytes: 1_000, maxMs: 400 }) });
      async function* slow(): AsyncGenerator<ArrivingFile> {
        await new Promise((resolve) => setTimeout(resolve, 150));
        yield { name: 'a.pdf', bytes: pdf() };
      }
      await expect(handler.execute(new UploadDaoImportCommand(ADMIN, slow(), { stop: () => undefined, received: () => bytes }))).resolves.toMatchObject({ status: 'reading' });
      let stopped = false;
      async function* endlessly(): AsyncGenerator<ArrivingFile> {
        await new Promise(() => undefined);
        yield { name: 'b.pdf', bytes: pdf() };
      }
      const started = Date.now();
      await expect(handler.execute(new UploadDaoImportCommand(ADMIN, endlessly(), { stop: () => (stopped = true), received: () => bytes }))).rejects.toThrow();
      expect(stopped).toBe(true);
      expect(Date.now() - started).toBeGreaterThanOrEqual(400);
    } finally {
      clearInterval(flowing);
    }
  });

  it('keeps nothing a slow store finishes after the cut: its bytes go, and no draft is made', async () => {
    let finish!: () => void;
    const putWaits = new Promise<void>((resolve) => (finish = resolve));
    const { handler, blobs, created } = setUp({ gate: new DaoUploadGate({ idleMs: 30, minBytes: 1, maxMs: 1_000 }), putWaits });
    const under = handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'a.pdf', bytes: pdf() }, { name: 'b.pdf', bytes: pdf() }])));
    await expect(under).rejects.toThrow();
    finish();
    await vi.waitFor(() => expect(blobs.size).toBe(0));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(blobs.size).toBe(0);
    expect(created).toEqual([]);
  });

  it('cuts a body sent drop by drop — a byte a while, never enough in a stretch', async () => {
    let bytes = 0;
    const dripping = setInterval(() => (bytes += 1), 25);
    try {
      const { handler, blobs } = setUp({ gate: new DaoUploadGate({ idleMs: 60, minBytes: 64, maxMs: 5_000 }) });
      const body = (() => {
        let cut!: (error: Error) => void;
        const cutting = new Promise<never>((_, reject) => (cut = reject));
        async function* files(): AsyncGenerator<ArrivingFile> {
          yield { name: 'a.pdf', bytes: pdf() };
          await cutting;
        }
        return { files: files(), stop: () => cut(new Error('aborted')) };
      })();
      const started = Date.now();
      await expect(handler.execute(new UploadDaoImportCommand(ADMIN, body.files, { stop: body.stop, received: () => bytes }))).rejects.toThrow();
      expect(Date.now() - started).toBeLessThan(1_000);
      await vi.waitFor(() => expect(blobs.size).toBe(0));
    } finally {
      clearInterval(dripping);
    }
  });

  it('never counts a slow store against the sender: its wait is the server’s', async () => {
    let finish!: () => void;
    const putWaits = new Promise<void>((resolve) => (finish = resolve));
    setTimeout(() => finish(), 200);
    const { handler } = setUp({ gate: new DaoUploadGate({ idleMs: 30, minBytes: 1, maxMs: 5_000 }), putWaits });
    let stopped = false;
    await expect(
      handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'a.pdf', bytes: pdf() }]), { stop: () => (stopped = true), received: () => 0 })),
    ).resolves.toMatchObject({ status: 'reading' });
    expect(stopped).toBe(false);
  });

  it('counts the silence around the server’s work: a store busy at each look never keeps a silent body alive', async () => {
    vi.useFakeTimers();
    try {
      const gate = new DaoUploadGate({ idleMs: 300, minBytes: 1, maxMs: 10_000 });
      const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      let stopped = false;
      const ending = gate
        .alone(
          'org',
          async ({ cut, serverSide }) => {
            await wait(50);
            // The server at work at every look, the body silent in between.
            while (!cut.aborted) {
              await serverSide(() => wait(80));
              await wait(20);
            }
          },
          { stop: () => (stopped = true), received: () => 0 },
        )
        .catch((error: Error) => error);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(stopped).toBe(true);
      expect(await ending).toBeInstanceOf(Error);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a draft opened as the cut came: whole, its files with it, in line', async () => {
    let finish!: () => void;
    const createWaits = new Promise<void>((resolve) => (finish = resolve));
    const { handler, blobs, created } = setUp({ gate: new DaoUploadGate({ idleMs: 1_000, minBytes: 1, maxMs: 60 }), createWaits, removeFails: true });
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'a.pdf', bytes: pdf() }])))).rejects.toThrow();
    finish();
    await vi.waitFor(() => expect(created).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(created[0]!.status).toBe('reading');
    expect(created[0]!.files.map(({ storageKey }) => blobs.has(storageKey))).toEqual([true]);
  });

  it('leaves to the purge a draft not opened whose row would not go: its bytes gone, its row still unseen', async () => {
    const { handler, blobs, created, sending } = setUp({ removeFails: true });
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'a.xlsx', bytes: xlsx() }])))).rejects.toThrow();
    expect(blobs.size).toBe(0);
    expect(created).toEqual([]);
    expect(sending.size).toBe(1);
  });
});

describe('« Relire » a failed draft', () => {
  it('puts a failed draft back in line from its first attempt, refuses one that did not fail, and an unknown one', async () => {
    const { handler, drafts, created } = setUp();
    const draft = await handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'a.pdf', bytes: pdf() }])));
    const again = new ReadDaoImportAgainHandler(drafts, new ContractImportGate());
    await expect(again.execute(new ReadDaoImportAgainCommand(ADMIN, draft.id))).rejects.toBeInstanceOf(DaoImportNotFailedException);
    Object.assign(created[0]!, { status: 'failed', failure: 'daoImport.failures.providerError', attempts: 3 });
    await expect(again.execute(new ReadDaoImportAgainCommand(ADMIN, draft.id))).resolves.toMatchObject({ status: 'reading', failure: null, attempts: 0 });
    await expect(again.execute(new ReadDaoImportAgainCommand(ADMIN, '00000000-0000-4000-8000-000000000000'))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('refuses a draft read again as often as it may, and a pace past the imports’ own', async () => {
    const { drafts } = setUp();
    const spent = new ReadDaoImportAgainHandler({ ...drafts, readAgain: async () => 'spent' }, new ContractImportGate());
    await expect(spent.execute(new ReadDaoImportAgainCommand(ADMIN, 'x'))).rejects.toBeInstanceOf(DaoImportReadAgainSpentException);
    const again = new ReadDaoImportAgainHandler({ ...drafts, readAgain: async () => null }, new ContractImportGate(() => 0));
    for (let n = 0; n < IMPORT_RATE.limit; n += 1) {
      await expect(again.execute(new ReadDaoImportAgainCommand(ADMIN, 'x'))).rejects.toBeInstanceOf(ResourceNotFoundException);
    }
    await expect(again.execute(new ReadDaoImportAgainCommand(ADMIN, 'x'))).rejects.toMatchObject({ status: 429 });
  });

  it('asks for what sending asks: contract:manage and worksite:manage on every worksite', async () => {
    const { drafts } = setUp();
    const oneSite = { ...ADMIN, grant: ONE_SITE };
    await expect(new ReadDaoImportAgainHandler(drafts, new ContractImportGate()).execute(new ReadDaoImportAgainCommand(oneSite, 'x'))).rejects.toBeInstanceOf(DaoImportForbiddenException);
  });
});

describe('deleting a draft', () => {
  function deleting(answer: Awaited<ReturnType<DaoImportPort['withdraw']>>, store: Partial<BlobStore> = {}, remove: () => Promise<void> = async () => undefined) {
    const steps: string[] = [];
    const { drafts } = setUp();
    const handler = new DeleteDaoImportHandler(
      {
        ...drafts,
        withdraw: async (id, author) => {
          steps.push(`withdraw ${id} ${author}`);
          return answer;
        },
        remove: async () => {
          steps.push('row');
          await remove();
        },
      },
      { available: true, put: async () => undefined, get: async () => null, signedUrl: async () => '', delete: async (key) => void steps.push(key), ...store },
    );
    return { steps, run: (caller = ADMIN) => handler.execute(new DeleteDaoImportCommand(caller, 'd')) };
  }

  it('takes it out of reach, then its bytes, then its row', async () => {
    const { steps, run } = deleting({ storageKeys: ['a', 'b'] });
    await run();
    expect(steps).toEqual(['withdraw d null', 'a', 'b', 'row']);
  });

  it('leaves who deleted which draft in the log, by ids alone — nothing when refused', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    try {
      await deleting({ storageKeys: ['a'] }).run();
      expect(log.mock.calls).toEqual([[{ event: 'daoImport.deleted', daoImportId: 'd', by: 'u-admin' }]]);
      for (const refused of [null, 'notReady', 'alreadyValidated'] as const) {
        await expect(deleting(refused).run()).rejects.toThrow();
      }
      expect(log).toHaveBeenCalledOnce();
    } finally {
      log.mockRestore();
    }
  });

  it('keeps the row when a byte would not go, and says deleted all the same — as when the row would not', async () => {
    const stuck = deleting({ storageKeys: ['a'] }, { delete: async () => Promise.reject(new Error('store unavailable')) });
    await expect(stuck.run()).resolves.toBeUndefined();
    expect(stuck.steps).toEqual(['withdraw d null']);
    const rowStays = deleting({ storageKeys: ['a'] }, {}, async () => Promise.reject(new Error('database unavailable')));
    await expect(rowStays.run()).resolves.toBeUndefined();
  });

  it('refuses one read, validated or out of reach, and whoever may not send — no byte touched', async () => {
    for (const [answer, refusal] of [
      ['notReady', DaoImportUnderReadingException],
      ['alreadyValidated', DaoImportAlreadyValidatedException],
      [null, ResourceNotFoundException],
    ] as const) {
      const { steps, run } = deleting(answer);
      await expect(run()).rejects.toBeInstanceOf(refusal);
      expect(steps).toEqual(['withdraw d null']);
    }
    const { steps, run } = deleting({ storageKeys: ['a'] });
    await expect(run({ ...ADMIN, grant: ONE_SITE })).rejects.toBeInstanceOf(DaoImportForbiddenException);
    expect(steps).toEqual([]);
  });
});

describe('a draft written down before its bytes', () => {
  it('takes a refused sending back whole — its bytes, then its row', async () => {
    const { handler, blobs, sending, created } = setUp();
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'a.pdf', bytes: pdf() }, { name: 'b.html', bytes: Buffer.from('<html>') }])))).rejects.toBeInstanceOf(
      DaoImportFileException,
    );
    expect([blobs.size, sending.size, created.length]).toEqual([0, 0, 0]);
  });

  it('leaves the row `uploading` when a byte would not go: the daily purge tries again', async () => {
    const { handler, blobs, sending, created } = setUp({ deleteFails: true });
    await expect(handler.execute(new UploadDaoImportCommand(ADMIN, arriving([{ name: 'a.pdf', bytes: pdf() }, { name: 'b.html', bytes: Buffer.from('<html>') }])))).rejects.toBeInstanceOf(
      DaoImportFileException,
    );
    expect(blobs.size).toBe(1);
    expect([...sending.values()].map(({ files }) => files.map(({ storageKey }) => storageKey))).toEqual([[...blobs.keys()]]);
    expect(created).toEqual([]);
  });
});
