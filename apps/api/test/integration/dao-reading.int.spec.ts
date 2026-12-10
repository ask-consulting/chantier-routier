import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { DAO_IMPORT_FAILURES, DAO_IMPORT_LIMITS, DOCX_CONTENT_TYPE, UserRole, type IDaoProposal } from '@chantia/shared';
import { ContractImportGate } from '../../src/app/contract/application/contract-import.gate';
import { xlsx } from '../../src/app/contract/infrastructure/xlsx-fixtures';
import { XlsxSheetReader } from '../../src/app/contract/infrastructure/xlsx-sheet-reader';
import { DaoReadingService } from '../../src/app/dao/application/dao-reading.service';
import { DaoUploadPurge } from '../../src/app/dao/application/dao-upload-purge.service';
import type { DaoImportFileRecord } from '../../src/app/dao/domain/dao-import.port';
import type { DaoReader, DaoReading } from '../../src/app/dao/domain/dao-reader.port';
import { PrismaDaoImportQueue } from '../../src/app/dao/infrastructure/dao-import.queue';
import { DaoImportRepository } from '../../src/app/dao/infrastructure/dao-import.repository';
import { UnavailableDaoReader } from '../../src/app/dao/infrastructure/unavailable-dao-reader';
import { ProcessPdfTextReader } from '../../src/app/dao/infrastructure/process-pdf-text-reader';
import { ProcessOfficeArchiveReader } from '../../src/app/dao/infrastructure/process-office-archive-reader';
import { PDFDocument } from 'pdf-lib';
import { strToU8, zipSync } from 'fflate';
import type { BlobStore } from '../../src/app/files/domain/file.ports';
import { harness } from './harness';

/**
 * A tender file read in the background (docs/29, PR 3c), against Postgres:
 * the line, the Excel read without AI, each draft in its own company.
 */
describe('the drafts of a tender file, read in line', () => {
  const h = harness();
  const drafts = new DaoImportRepository(h.prisma);
  const queue = new PrismaDaoImportQueue(h.base as never);
  const blobs = new Map<string, Buffer>();
  const store: BlobStore = {
    available: true,
    put: async (key, bytes) => void blobs.set(key, Buffer.from(bytes)),
    delete: async (key) => void blobs.delete(key),
    signedUrl: async () => '',
    get: async (key) => blobs.get(key) ?? null,
  };
  /** What the AI would answer, and the company it was asked in. */
  let answer: DaoReading = { failure: DAO_IMPORT_FAILURES.aiDisabled };
  const askedIn: (string | null)[] = [];
  const reader: DaoReader = {
    read: async () => {
      askedIn.push(h.tenant.current());
      return answer;
    },
  };
  const service = (with_: DaoReader = reader) =>
    new DaoReadingService(queue, drafts, store, with_, new XlsxSheetReader(), new ProcessPdfTextReader(), new ProcessOfficeArchiveReader(), new ContractImportGate(), h.tenant);
  const ours: string[] = [];

  afterEach(async () => {
    // Out of the line: the database is the whole suite's.
    await h.base.daoImport.updateMany({ where: { id: { in: ours }, status: 'reading' }, data: { status: 'failed', failure: DAO_IMPORT_FAILURES.providerError } });
  });

  afterAll(async () => {
    await h.base.$disconnect();
  });

  /** A draft of a new company, its files' bytes kept: the oldest in line. */
  async function aDraft(files: { kind: 'pdf' | 'docx' | 'xlsx'; bytes: Buffer; pages?: number }[], within?: { organizationId: string; accounts: { id: string }[] }) {
    const { organizationId, accounts } = within ?? (await h.company([{ role: UserRole.ADMIN }]));
    const id = randomUUID();
    const records: DaoImportFileRecord[] = files.map(({ kind, bytes, pages }) => {
      const fileId = randomUUID();
      const storageKey = `org/${organizationId}/dao/${id}/${fileId}.${kind}`;
      blobs.set(storageKey, bytes);
      const contentType = { pdf: 'application/pdf', docx: DOCX_CONTENT_TYPE, xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }[kind];
      return { id: fileId, storageKey, kind, contentType, size: bytes.length, originalName: `f.${kind}`, pages: pages ?? null, truncated: false };
    });
    await h.as(organizationId, async () => {
      await drafts.begin({ id, organizationId, createdById: accounts[0]!.id, createdByName: 'Test' });
      for (const record of records) {
        await drafts.addFile(id, record);
      }
      await drafts.open(id);
    });
    await h.base.daoImport.update({ where: { id }, data: { createdAt: new Date('2000-01-01T00:00:00Z'), queuedAt: new Date('2000-01-01T00:00:00Z') } });
    ours.push(id);
    return { organizationId, accounts, id, files: records };
  }
  /** A made-up PDF of one blank page: read by the real thread. */
  let pdf: Buffer;
  beforeAll(async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    pdf = Buffer.from(await doc.save());
  });
  const row = (id: string) => h.base.daoImport.findUniqueOrThrow({ where: { id } });
  /** As `claim` leaves it: a lease of its own, what the reading's end must name. */
  const held = async (id: string) => {
    const lease = randomUUID();
    await h.base.daoImport.update({ where: { id }, data: { leaseId: lease, leaseUntil: new Date(Date.now() + 60_000) } });
    return lease;
  };

  it('reads the Excel without AI: ready, its lines and their count kept together', async () => {
    const schedule = Buffer.from(
      xlsx([
        ['N°', 'Désignation', 'Unité', 'Quantité', 'Prix unitaire'],
        ['1.1', 'Déblai', 'm3', 1200, 3.5],
        ['1.2', 'Remblai', 'm3', 800, 4],
      ]),
    );
    const a = await aDraft([{ kind: 'pdf', bytes: pdf }, { kind: 'xlsx', bytes: schedule }]);
    await h.as(a.organizationId, async () => service().readOne(a.id, a.organizationId, await held(a.id)));
    const read = await row(a.id);
    expect(read).toMatchObject({ status: 'ready', failure: null, itemCount: 2, leaseUntil: null });
    const proposal = read.proposal as unknown as IDaoProposal;
    expect(proposal.items.map(({ number, contractQuantity, unitPrice, source }) => ({ number, contractQuantity, unitPrice, source }))).toEqual([
      { number: '1.1', contractQuantity: 1200, unitPrice: 3500, source: { fileId: a.files[1]!.id, page: null } },
      { number: '1.2', contractQuantity: 800, unitPrice: 4000, source: { fileId: a.files[1]!.id, page: null } },
    ]);
    expect(askedIn).toEqual([]);
  });

  it('fails a workbook it cannot read as unreadableXlsx, and a PDF alone as aiDisabled while there is no AI', async () => {
    const broken = await aDraft([{ kind: 'pdf', bytes: pdf }, { kind: 'xlsx', bytes: Buffer.from('not a workbook') }]);
    await h.as(broken.organizationId, async () => service().readOne(broken.id, broken.organizationId, await held(broken.id)));
    expect(await row(broken.id)).toMatchObject({ status: 'failed', failure: DAO_IMPORT_FAILURES.unreadableXlsx, proposal: null, itemCount: null });

    const alone = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    await h.as(alone.organizationId, async () => service(new UnavailableDaoReader()).readOne(alone.id, alone.organizationId, await held(alone.id)));
    expect(await row(alone.id)).toMatchObject({ status: 'failed', failure: DAO_IMPORT_FAILURES.aiDisabled });
  });

  it('reads a Word document’s text in parts before the AI, its parts counted; one that does not open fails as unreadableDocx', async () => {
    const document = Buffer.from(
      zipSync({
        '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'),
        'word/document.xml': strToU8('<?xml version="1.0"?><w:document xmlns:w="w"><w:body><w:p><w:r><w:t>Article 1 — Objet du marché</w:t></w:r></w:p></w:body></w:document>'),
      }),
    );
    const word = await aDraft([{ kind: 'docx', bytes: document }]);
    let given: { kind: string; text: unknown }[] = [];
    const seen: DaoReader = { read: async (files) => ((given = files.map(({ file, text }) => ({ kind: file.kind, text }))), { failure: DAO_IMPORT_FAILURES.aiDisabled }) };
    await h.as(word.organizationId, async () => service(seen).readOne(word.id, word.organizationId, await held(word.id)));
    expect(given).toEqual([{ kind: 'docx', text: ['Article 1 — Objet du marché'] }]);
    expect(await row(word.id)).toMatchObject({ status: 'failed', failure: DAO_IMPORT_FAILURES.aiDisabled });
    expect(await h.base.daoImportFile.findMany({ where: { daoImportId: word.id }, select: { pages: true } })).toEqual([{ pages: 1 }]);

    const broken = await aDraft([{ kind: 'docx', bytes: Buffer.from('PK word made up') }]);
    await h.as(broken.organizationId, async () => service(seen).readOne(broken.id, broken.organizationId, await held(broken.id)));
    expect(await row(broken.id)).toMatchObject({ status: 'failed', failure: DAO_IMPORT_FAILURES.unreadableDocx });
  });

  it('reads each PDF before the AI: one that is not fails the draft with its reason, one that is keeps its pages', async () => {
    const bogus = await aDraft([{ kind: 'pdf', bytes: Buffer.from('<html>not a PDF</html>') }]);
    await h.as(bogus.organizationId, async () => service(new UnavailableDaoReader()).readOne(bogus.id, bogus.organizationId, await held(bogus.id)));
    expect(await row(bogus.id)).toMatchObject({ status: 'failed', failure: DAO_IMPORT_FAILURES.unreadablePdf });

    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    const two = await aDraft([{ kind: 'pdf', bytes: Buffer.from(await doc.save()) }]);
    await h.as(two.organizationId, async () => service(new UnavailableDaoReader()).readOne(two.id, two.organizationId, await held(two.id)));
    expect(await row(two.id)).toMatchObject({ status: 'failed', failure: DAO_IMPORT_FAILURES.aiDisabled });
    expect((await h.base.daoImportFile.findUniqueOrThrow({ where: { id: two.files[0]!.id } })).pages).toBe(2);
  });

  it('never keeps an answer as it came: one naming a page past the file fails as invalidAnswer', async () => {
    const a = await aDraft([{ kind: 'pdf', bytes: pdf, pages: 3 }]);
    const fileId = a.files[0]!.id;
    answer = { answer: { items: [{ number: '1', label: 'Déblai', unit: 'm3', contractQuantity: 1, source: { fileId, page: 9 } }] } };
    await h.as(a.organizationId, async () => service().readOne(a.id, a.organizationId, await held(a.id)));
    expect(await row(a.id)).toMatchObject({ status: 'failed', failure: DAO_IMPORT_FAILURES.invalidAnswer, proposal: null });
    answer = { failure: DAO_IMPORT_FAILURES.aiDisabled };
  });

  it('takes the oldest draft in line, in its own company, and never the same one twice while leased', async () => {
    const a = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    const b = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    await h.base.daoImport.update({ where: { id: b.id }, data: { queuedAt: new Date('1999-01-01T00:00:00Z') } });
    askedIn.length = 0;
    await service().tick();
    await service().tick();
    expect(askedIn).toEqual([b.organizationId, a.organizationId]);
    expect((await row(a.id)).attempts).toBe(1);
    // A third look finds both done: neither taken again.
    expect(await queue.claim().then((next) => (next && ours.includes(next.id) ? next.id : null))).toBeNull();
  });

  it('takes a draft again after its server stopped mid-reading, up to the last attempt, and only then fails it', async () => {
    const a = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    const restart = () => h.base.daoImport.update({ where: { id: a.id }, data: { leaseUntil: new Date(Date.now() - 1_000) } });
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      // Claimed, then the server is gone before any answer: its lease runs out.
      while (true) {
        const next = await queue.claim();
        if (!next || next.id === a.id) {
          expect(next?.id).toBe(a.id);
          break;
        }
        await h.base.daoImport.update({ where: { id: next.id }, data: { status: 'failed', failure: DAO_IMPORT_FAILURES.providerError } });
      }
      await restart();
      await queue.expire();
      expect(await row(a.id)).toMatchObject({ attempts: attempt, status: attempt < 3 ? 'reading' : 'failed', failure: attempt < 3 ? null : DAO_IMPORT_FAILURES.providerError });
    }
  });

  it('fails a draft whose every attempt ended with no answer, and reads a failed one again from its first attempt', async () => {
    const a = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    await h.base.daoImport.update({ where: { id: a.id }, data: { attempts: 3, leaseUntil: new Date(Date.now() - 1_000) } });
    await queue.expire();
    expect(await row(a.id)).toMatchObject({ status: 'failed', failure: DAO_IMPORT_FAILURES.providerError });

    const other = await h.company([{ role: UserRole.ADMIN }]);
    expect(await h.as(other.organizationId, () => drafts.readAgain(a.id, null))).toBeNull();
    expect(await h.as(a.organizationId, () => drafts.readAgain(a.id, null))).toMatchObject({ status: 'reading', failure: null, attempts: 0 });
    expect(await h.as(a.organizationId, () => drafts.readAgain(a.id, null))).toBe('notFailed');
  });

  /** Takes from the line until one of these comes, every other put out of it: the database is the whole suite's. */
  async function claimOf(ids: string[]) {
    for (let next = await queue.claim(); next; next = await queue.claim()) {
      if (ids.includes(next.id)) {
        return next;
      }
      await h.base.daoImport.update({ where: { id: next.id }, data: { status: 'failed', failure: DAO_IMPORT_FAILURES.providerError } });
    }
    return null;
  }

  it('keeps nothing of a reading whose lease ran out: the one that took the draft again decides', async () => {
    const a = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    const first = (await claimOf([a.id]))!;
    await h.base.daoImport.update({ where: { id: a.id }, data: { leaseUntil: new Date(Date.now() - 1_000) } });
    const second = (await claimOf([a.id]))!;
    expect(second.lease).not.toBe(first.lease);

    const proposal = { failure: DAO_IMPORT_FAILURES.aiDisabled } as const;
    expect(await h.as(a.organizationId, () => drafts.finish(a.id, first.lease, proposal))).toBe(false);
    expect(await h.as(a.organizationId, () => drafts.release(a.id, first.lease))).toBe(false);
    expect(await row(a.id)).toMatchObject({ status: 'reading', attempts: 2, leaseId: second.lease });
    expect(await h.as(a.organizationId, () => drafts.finish(a.id, second.lease, proposal))).toBe(true);
    expect(await row(a.id)).toMatchObject({ status: 'failed', leaseId: null });
  });

  it('reads another company while one has ten drafts in line, one of its own at a time', async () => {
    const many = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    const rest = [];
    for (let n = 0; n < 9; n += 1) {
      rest.push((await aDraft([{ kind: 'pdf', bytes: pdf }], many)).id);
    }
    const other = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    await h.base.daoImport.update({ where: { id: other.id }, data: { queuedAt: new Date() } });
    const ours = [many.id, ...rest, other.id];

    const first = (await claimOf(ours))!;
    expect(first.organizationId).toBe(many.organizationId);
    // One of its drafts is read: the other company's comes, though queued last.
    expect((await claimOf(ours))!.id).toBe(other.id);
    await drafts.finish(first.id, first.lease, { failure: DAO_IMPORT_FAILURES.aiDisabled });
    expect(await claimOf(ours)).toMatchObject({ organizationId: many.organizationId });
  });

  it('never takes a draft of a company another instance is taking one of, and makes a company wait a turn when its draft is released', async () => {
    const a = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    const second = await aDraft([{ kind: 'pdf', bytes: pdf }], a);
    const b = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    await h.base.daoImport.update({ where: { id: b.id }, data: { queuedAt: new Date(Date.now() + 60_000) } });
    // Another instance mid-taking: company A's first draft leased, not yet committed.
    let commit!: () => void;
    const held = new Promise<void>((resolve) => (commit = resolve));
    let taking!: () => void;
    const taken = new Promise<void>((resolve) => (taking = resolve));
    const other = h.base.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('dao_imports.claim'))`;
      await tx.$executeRaw`UPDATE "public"."dao_imports" SET "lease_until" = now() + interval '5 minutes', "lease_id" = gen_random_uuid(), "claimed_at" = now(), "attempts" = 1 WHERE "id" = ${a.id}::uuid`;
      taking();
      await held;
    }, { timeout: 20_000 });
    await taken;
    const claiming = claimOf([second.id, b.id]);
    // Waits for the other taking, then sees its lease: company B's, though queued last.
    await new Promise((resolve) => setTimeout(resolve, 300));
    commit();
    await other;
    expect((await claiming)!.id).toBe(b.id);

    await h.base.daoImport.update({ where: { id: a.id }, data: { leaseUntil: null, leaseId: null, status: 'failed', failure: DAO_IMPORT_FAILURES.providerError } });
    const next = (await claimOf([second.id]))!;
    const claimedAt = (await row(second.id)).claimedAt;
    expect(claimedAt).not.toBeNull();
    expect(await h.as(second.organizationId, () => drafts.release(second.id, next.lease))).toBe(true);
    expect(await row(second.id)).toMatchObject({ claimedAt, attempts: 0, leaseId: null });
  });

  it('puts a draft read again at the end of its company’s line, three times at most', async () => {
    const a = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    for (let n = 1; n <= 3; n += 1) {
      await h.base.daoImport.update({ where: { id: a.id }, data: { status: 'failed', failure: DAO_IMPORT_FAILURES.providerError, queuedAt: new Date('2000-01-01T00:00:00Z') } });
      expect(await h.as(a.organizationId, () => drafts.readAgain(a.id, null))).toMatchObject({ status: 'reading' });
      expect((await row(a.id)).queuedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    }
    await h.base.daoImport.update({ where: { id: a.id }, data: { status: 'failed', failure: DAO_IMPORT_FAILURES.providerError } });
    expect(await h.as(a.organizationId, () => drafts.readAgain(a.id, null))).toBe('spent');
    expect(await row(a.id)).toMatchObject({ status: 'failed', readAgains: 3 });
  });

  it('moves on from a reading past its time: nothing kept, the draft left to its lease', async () => {
    const a = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    let stopped: AbortSignal | undefined;
    const never: DaoReader = { read: (_files, stop) => ((stopped = stop), new Promise(() => undefined)) };
    const slow = service(never);
    // Past the PDF's text, read in a thread first: the time runs out at the reader.
    slow.maxMs = 3000;
    await h.as(a.organizationId, async () => slow.readOne(a.id, a.organizationId, await held(a.id)));
    expect(stopped?.aborted).toBe(true);
    expect(await row(a.id)).toMatchObject({ status: 'reading', failure: null });
  });

  it('purges a sending left half-way, bytes first, and never a draft in line, read or validated', async () => {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const id = randomUUID();
    const fileId = randomUUID();
    const storageKey = `org/${organizationId}/dao/${id}/${fileId}.pdf`;
    // A server gone between a put and the end of the sending.
    await h.as(organizationId, async () => {
      await drafts.begin({ id, organizationId, createdById: accounts[0]!.id, createdByName: 'Test' });
      await drafts.addFile(id, { id: fileId, storageKey, kind: 'pdf', contentType: 'application/pdf', size: pdf.length, originalName: 'a.pdf', pages: null, truncated: false });
    });
    blobs.set(storageKey, pdf);
    // Drafts in every other state, as old: their bytes never go.
    const kept = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    const ready = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    const failed = await aDraft([{ kind: 'pdf', bytes: pdf }]);
    await h.base.daoImport.update({ where: { id: ready.id }, data: { status: 'ready' } });
    await h.base.daoImport.update({ where: { id: failed.id }, data: { status: 'failed', failure: DAO_IMPORT_FAILURES.providerError } });
    const others = [kept, ready, failed];
    await h.base.daoImport.updateMany({ where: { id: { in: [id, ...others.map((other) => other.id)] } }, data: { createdAt: new Date(Date.now() - 2 * 60 * 60_000) } });

    // Not shown, not read, not read again, while it is being sent.
    expect(await h.as(organizationId, () => drafts.find(id, null))).toBeNull();
    expect(await h.as(organizationId, () => drafts.list(null))).toEqual([]);
    expect(await h.as(organizationId, () => drafts.readAgain(id, null))).toBeNull();
    await h.base.daoImport.updateMany({ where: { id: { in: others.map((other) => other.id) } }, data: { leaseUntil: new Date(Date.now() + 60_000) } });
    for (let next = await queue.claim(); next; next = await queue.claim()) {
      expect(next.id).not.toBe(id);
      await h.base.daoImport.update({ where: { id: next.id }, data: { status: 'failed', failure: DAO_IMPORT_FAILURES.providerError } });
    }

    // Past the longest a sending lasts, but within the room left: not yet.
    await h.base.daoImport.update({ where: { id }, data: { createdAt: new Date(Date.now() - DAO_IMPORT_LIMITS.uploadMaxMs - 60_000) } });
    await new DaoUploadPurge(queue, store).run();
    expect(blobs.has(storageKey)).toBe(true);
    await h.base.daoImport.update({ where: { id }, data: { createdAt: new Date(Date.now() - 2 * 60 * 60_000) } });

    // A delete failing: the row stays, and the next run takes it.
    const failing: BlobStore = { ...store, delete: async () => Promise.reject(new Error('store unavailable')) };
    expect(await new DaoUploadPurge(queue, failing).run()).toBe(0);
    expect(await h.base.daoImport.count({ where: { id } })).toBe(1);
    await new DaoUploadPurge(queue, store).run();
    expect(blobs.has(storageKey)).toBe(false);
    expect(await h.base.daoImport.count({ where: { id } })).toBe(0);
    expect(await h.base.daoImportFile.count({ where: { daoImportId: id } })).toBe(0);
    for (const other of others) {
      expect(await h.base.daoImport.count({ where: { id: other.id } })).toBe(1);
      expect(blobs.has(other.files[0]!.storageKey)).toBe(true);
    }
  });
});
