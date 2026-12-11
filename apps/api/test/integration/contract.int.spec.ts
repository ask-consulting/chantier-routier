import { randomUUID } from 'node:crypto';
import multipart from '@fastify/multipart';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import Fastify from 'fastify';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { MAX_FILE_BYTES, Permission, UserRole, WorksiteStatus } from '@chantia/shared';
import { ContractImportGate } from '../../src/app/contract/application/contract-import.gate';
import { ImportContractItemsCommand, ImportContractItemsHandler } from '../../src/app/contract/application/contract-import.handlers';
import {
  ContractItemRemovedException,
  ScheduleClosedException,
  ShareMeasuredException,
  WorksiteCompletedException,
} from '../../src/app/contract/domain/contract.exceptions';
import { shareWithoutPrices } from '../../src/app/contract/application/contract.handlers';
import { ContractRepository } from '../../src/app/contract/infrastructure/contract.repository';
import { planContractImport, SECTION_LABEL_MAX } from '../../src/app/contract/domain/contract-import';
import { CONTRACT_IMPORT_LIMITS } from '@chantia/shared';
import { xlsx } from '../../src/app/contract/infrastructure/xlsx-fixtures';
import { XlsxSheetReader } from '../../src/app/contract/infrastructure/xlsx-sheet-reader';
import { ContractImportController } from '../../src/app/contract/presentation/contract-import.controller';
import { DomainException } from '../../src/app/shared/domain/domain.exception';
import { ResourceNotFoundException } from '../../src/app/shared/domain/exceptions/not-found.exception';
import { harness } from './harness';

/**
 * The schedule on a real Postgres: what one company cannot reach of
 * another's, what stays frozen once measured, what a completed worksite
 * refuses — read under its lock — and two lists written at once on one task.
 */
describe('the contract schedule, on a real database', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());
  const repository = new ContractRepository(h.prisma);
  const entry = { doneOn: '2026-12-01', quantity: 10, pkStartM: 0, pkEndM: 100, note: null };

  /** A company with one worksite, one task, one item linked to it, and one quantity recorded. */
  async function aSchedule() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const db = h.base;
    const worksite = await db.worksite.create({
      data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' },
    });
    const task = await db.worksiteTask.create({
      data: { organizationId, worksiteId: worksite.id, level: 'task', label: 'Tranche 1', sortOrder: 1 },
    });
    const item = (number: string, position: number) =>
      db.contractItem.create({
        data: {
          organizationId,
          worksiteId: worksite.id,
          number,
          label: `Article ${number}`,
          unit: 'm3',
          unitPrice: 42_000n,
          contractQuantity: 1000,
          position,
        },
      });
    const [measured, spare] = [await item('3.1', 1), await item('3.2', 2)];
    const share = await db.taskContractItem.create({
      data: { organizationId, taskId: task.id, contractItemId: measured.id, plannedQuantity: 600 },
    });
    const ref = {
      id: share.id,
      taskId: task.id,
      contractItemId: measured.id,
      worksiteId: worksite.id,
      worksiteCompleted: false,
      worksiteStartsOn: null,
    };
    const recorded = await h.as(organizationId, () => repository.recordQuantity(organizationId, ref, entry, accounts[0]!.id));
    const as = <T>(work: () => Promise<T>) => h.as(organizationId, work);
    return { organizationId, worksite, task, measured, spare, share: ref, recorded, as, author: accounts[0]!.id };
  }

  it('lets no company reach another’s item, share or quantity', async () => {
    const theirs = await aSchedule();
    const { organizationId: mine } = await h.company([{ role: UserRole.ADMIN }]);
    const as = <T>(work: () => Promise<T>) => h.as(mine, work);

    expect(await as(() => repository.findItem(theirs.measured.id))).toBeNull();
    expect(await as(() => repository.findShare(theirs.share.id))).toBeNull();
    expect(await as(() => repository.findEntry(theirs.recorded.id))).toBeNull();
    expect(await as(() => repository.listItems(theirs.worksite.id))).toEqual([]);
    expect(await as(() => repository.listQuantities(theirs.worksite.id, {}))).toEqual([]);
    expect(await as(() => repository.updateItem(mine, theirs.spare.id, { label: 'pris' }, false))).toBeNull();
    expect(await as(() => repository.deleteItem(theirs.spare.id))).toBe('missing');
    // Their task's list, written from another company: not found, nothing touched.
    await expect(
      as(() => repository.replaceShares(mine, theirs.task.id, [{ contractItemId: theirs.spare.id, plannedQuantity: 1 }])),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);

    const spare = await h.base.contractItem.findUniqueOrThrow({ where: { id: theirs.spare.id } });
    expect(spare).toMatchObject({ label: 'Article 3.2', deletedAt: null });
    expect(await h.base.taskContractItem.count({ where: { taskId: theirs.task.id } })).toBe(1);
  });

  it('reads a worksite’s chapters in order, and each item’s; the database ties an item to a chapter of its own worksite and company only (docs/28)', async () => {
    const mine = await aSchedule();
    const theirs = await aSchedule();
    const section = (of: typeof mine, number: string | null, label: string, position: number, worksiteId = of.worksite.id) =>
      h.base.contractSection.create({ data: { organizationId: of.organizationId, worksiteId, number, label, position } });
    const roads = await section(mine, 'A', 'Construction des chaussées', 2);
    const works = await section(mine, null, 'Travaux préparatoires', 1);
    await h.base.contractItem.update({ where: { id: mine.measured.id }, data: { sectionId: roads.id } });

    expect(await mine.as(() => repository.listSections(mine.worksite.id))).toEqual([
      { id: works.id, number: null, label: 'Travaux préparatoires', position: 1 },
      { id: roads.id, number: 'A', label: 'Construction des chaussées', position: 2 },
    ]);
    expect((await mine.as(() => repository.listItems(mine.worksite.id))).map((item) => [item.number, item.sectionId])).toEqual([
      ['3.1', roads.id],
      ['3.2', null],
    ]);
    // Another company's chapters are not seen, even asked by its worksite's id.
    expect(await mine.as(() => repository.listSections(theirs.worksite.id))).toEqual([]);

    // Another company's chapter, or one of another worksite: refused by the database itself.
    const foreign = await section(theirs, 'A', 'Chaussées', 1);
    await expect(h.base.contractItem.update({ where: { id: mine.spare.id }, data: { sectionId: foreign.id } })).rejects.toThrow();
    const elsewhere = await h.base.worksite.create({ data: { organizationId: mine.organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN8', status: 'in_progress' } });
    const other = await section(mine, 'A', 'Chaussées', 1, elsewhere.id);
    await expect(h.base.contractItem.update({ where: { id: mine.spare.id }, data: { sectionId: other.id } })).rejects.toThrow();
    // Two chapters of one worksite never share a number; those without one may.
    await expect(section(mine, 'A', 'Encore', 3)).rejects.toThrow();
    await section(mine, null, 'Travaux préparatoires', 4);
    // A chapter is kept while an item stands under it; its label is checked.
    await expect(h.base.contractSection.delete({ where: { id: roads.id } })).rejects.toThrow();
    await expect(section(mine, 'B', '  Trottoirs', 5)).rejects.toThrow();
  });

  it('names each share’s chapter through its item — id, number, label, position — in the schedule’s order (docs/28)', async () => {
    const mine = await aSchedule();
    const roads = await h.base.contractSection.create({
      data: { organizationId: mine.organizationId, worksiteId: mine.worksite.id, number: null, label: 'Travaux divers', position: 3 },
    });
    // The spare item first in the schedule, under the chapter; the measured one after, under none.
    await h.base.contractItem.update({ where: { id: mine.spare.id }, data: { sectionId: roads.id, position: 0 } });
    await h.base.taskContractItem.create({
      data: { organizationId: mine.organizationId, taskId: mine.task.id, contractItemId: mine.spare.id, plannedQuantity: 5 },
    });

    const shares = await mine.as(() => repository.taskShares(mine.task.id));
    expect(shares.map(({ number, section }) => [number, section])).toEqual([
      ['3.2', { id: roads.id, number: null, label: 'Travaux divers', position: 3 }],
      ['3.1', null],
    ]);
    // Without budget:read, the prices go and the chapter stays.
    expect(shareWithoutPrices(shares[0]!)).toMatchObject({ section: { id: roads.id } });
  });

  it('places an import’s chapters among many on the worksite in a reasonable time, each label simplified once', async () => {
    const mine = await aSchedule();
    // A worksite already holding 1 000 chapters with no number, their labels long and accented.
    const long = (index: number) => `${'Échafaudage réglementé '.repeat(21)}${index}`.slice(0, 500);
    await h.base.contractSection.createMany({
      data: Array.from({ length: 1_000 }, (_, index) => ({ organizationId: mine.organizationId, worksiteId: mine.worksite.id, number: null, label: long(index), position: index + 1 })),
    });
    const sections = Array.from({ length: CONTRACT_IMPORT_LIMITS.sections }, (_, index) => ({ key: `row:${index}`, number: null, label: long(5_000 + index), row: index }));
    const lines = sections.map((section, index) => ({ row: index, number: `30.${index}`, label: 'Grave', unit: 'm3', contractQuantity: 1, sectionKey: section.key }));

    const started = performance.now();
    expect(await mine.as(() => repository.createItems(mine.organizationId, mine.worksite.id, lines, sections))).toEqual({ created: 200, sections: 200 });
    // The same labels again: all found, none created.
    const again = lines.map((line) => ({ ...line, number: `31.${line.row}` }));
    expect(await mine.as(() => repository.createItems(mine.organizationId, mine.worksite.id, again, sections))).toEqual({ created: 200, sections: 0 });
    // A few hundred milliseconds here; label by label against every chapter, past ten seconds.
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  it('answers 404 to an import on a worksite that is not there, and writes nothing', async () => {
    const mine = await aSchedule();
    const missing = randomUUID();
    await expect(
      mine.as(() => repository.createItems(mine.organizationId, missing, [{ row: 2, number: '1', label: 'Grave', unit: 'm3', contractQuantity: 1, sectionKey: 'A' }], [{ key: 'A', number: 'A', label: 'A', row: null }])),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(await h.base.contractSection.count({ where: { worksiteId: missing } })).toBe(0);
  });

  it('imports a chapter whose title is longer than the table holds: cut, and written — never a failed import', async () => {
    const mine = await aSchedule();
    const title = `A - ${'Construction des chaussées '.repeat(30)}`;
    const plan = planContractImport(
      [['N°', 'Désignation', 'U', 'Quantité'], [null, title], ['20.1', 'Grave', 'm3', 10]].map((cells, index) => ({
        row: index + 1,
        cells: cells.map((value) => (value === null ? undefined : { text: String(value), kind: typeof value === 'number' ? ('number' as const) : ('text' as const) })),
      })),
      new Set(),
      false,
    );
    expect(plan.problems).toEqual([]);
    expect(await mine.as(() => repository.createItems(mine.organizationId, mine.worksite.id, plan.lines, plan.sections!))).toEqual({ created: 1, sections: 1 });
    const [written] = await mine.as(() => repository.listSections(mine.worksite.id));
    // Cut at a space, the space goes: at most what the table holds.
    expect([...written!.label].length).toBeLessThanOrEqual(SECTION_LABEL_MAX);
    expect([...written!.label].length).toBeGreaterThan(SECTION_LABEL_MAX - 30);
    expect(written!.label.endsWith('…')).toBe(true);
  });

  it('imports under chapters: created after the worksite’s own, then reused — never one of another worksite or company (docs/28)', async () => {
    const mine = await aSchedule();
    const theirs = await aSchedule();
    const line = (number: string, sectionKey: string | null) => ({ row: 2, number, label: `Article ${number}`, unit: 'u', contractQuantity: 1, sectionKey });
    const section = (key: string, number: string | null, label: string) => ({ key, number, label, row: null });
    // Chapter « A » and an unnumbered « Divers » stand on another worksite of the same company, and on another company's.
    const elsewhere = await h.base.worksite.create({
      data: { organizationId: mine.organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN8', status: 'in_progress' },
    });
    const decoys = [
      { organizationId: mine.organizationId, worksiteId: elsewhere.id },
      { organizationId: theirs.organizationId, worksiteId: theirs.worksite.id },
    ];
    for (const at of decoys) {
      await h.base.contractSection.createMany({ data: [
        { ...at, number: 'A', label: 'Chaussées', position: 1 },
        { ...at, number: null, label: 'Divers', position: 2 },
      ] });
    }
    const kept = await h.base.contractSection.create({
      data: { organizationId: mine.organizationId, worksiteId: mine.worksite.id, number: null, label: 'Travaux préparatoires', position: 5 },
    });

    const first = await mine.as(() =>
      repository.createItems(
        mine.organizationId,
        mine.worksite.id,
        [line('10.1', 'A'), line('10.2', 'row:9'), line('10.3', 'prep'), line('10.4', null)],
        [section('A', 'A', 'Construction des chaussées'), section('row:9', null, 'DIVERS'), section('prep', null, 'travaux preparatoires')],
      ),
    );
    expect(first).toEqual({ created: 4, sections: 2 });
    const sections = await mine.as(() => repository.listSections(mine.worksite.id));
    expect(sections.map(({ number, label, position }) => [number, label, position])).toEqual([
      [null, 'Travaux préparatoires', 5],
      ['A', 'Construction des chaussées', 6],
      [null, 'DIVERS', 7],
    ]);
    const ids = new Map(sections.map((one) => [one.label, one.id]));
    expect(ids.get('Travaux préparatoires')).toBe(kept.id);
    const items = await mine.as(() => repository.listItems(mine.worksite.id));
    expect(items.filter((item) => item.number.startsWith('10.')).map((item) => [item.number, item.sectionId])).toEqual([
      ['10.1', ids.get('Construction des chaussées')],
      ['10.2', ids.get('DIVERS')],
      ['10.3', kept.id],
      ['10.4', null],
    ]);

    // Again: « A » by its number, « Divers » by its label, whatever the label sent now; nothing created.
    const again = await mine.as(() =>
      repository.createItems(mine.organizationId, mine.worksite.id, [line('11.1', 'A'), line('11.2', 'd')], [
        section('A', 'A', 'Chaussées, autrement dit'),
        section('d', null, 'Divers'),
      ]),
    );
    expect(again).toEqual({ created: 2, sections: 0 });
    expect((await mine.as(() => repository.listSections(mine.worksite.id))).map(({ label }) => label)).toEqual([
      'Travaux préparatoires',
      'Construction des chaussées',
      'DIVERS',
    ]);
    // What the preview compares the file's chapters with: this worksite's numbered ones, by number — never a decoy's.
    expect(await mine.as(() => repository.sectionLabels(mine.worksite.id))).toEqual(new Map([['A', 'Construction des chaussées']]));
    // A line at 0, imported as asked: the schedule holds it.
    expect(await mine.as(() => repository.createItems(mine.organizationId, mine.worksite.id, [{ ...line('12.1', null), contractQuantity: 0, zeroQuantity: true }], []))).toEqual({
      created: 1,
      sections: 0,
    });
    // The decoys were never written to an item of this worksite.
    const decoyIds = (await h.base.contractSection.findMany({ where: { worksiteId: { in: [elsewhere.id, theirs.worksite.id] } } })).map(({ id }) => id);
    const written = await h.base.contractItem.findMany({ where: { worksiteId: mine.worksite.id }, select: { sectionId: true } });
    expect(written.some(({ sectionId }) => sectionId !== null && decoyIds.includes(sectionId))).toBe(false);
  });

  it('writes a task’s list through the company filter: a share kept is updated, not doubled', async () => {
    const s = await aSchedule();

    const shares = await s.as(() =>
      repository.replaceShares(s.organizationId, s.task.id, [
        { contractItemId: s.measured.id, plannedQuantity: 650 },
        { contractItemId: s.spare.id, plannedQuantity: 100 },
      ]),
    );

    expect(shares.map((share) => [share.number, share.plannedQuantity])).toEqual([
      ['3.1', 650],
      ['3.2', 100],
    ]);
    const rows = await h.base.taskContractItem.findMany({ where: { taskId: s.task.id } });
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.organizationId === s.organizationId)).toBe(true);
    // The measured share keeps its id: its quantities stay on it.
    expect(rows.some((row) => row.id === s.share.id)).toBe(true);
  });

  it('takes the mark « to requalify » off a task linked to the schedule (docs/27)', async () => {
    const s = await aSchedule();
    await h.base.worksiteTask.update({ where: { id: s.task.id }, data: { requalify: true } });

    await s.as(() => repository.replaceShares(s.organizationId, s.task.id, [{ contractItemId: s.measured.id, plannedQuantity: 650 }]));

    expect((await h.base.worksiteTask.findUniqueOrThrow({ where: { id: s.task.id } })).requalify).toBe(false);
  });

  it('keeps a crew’s daily rate on a share, drops it when left out, and the database refuses 0', async () => {
    const s = await aSchedule();
    const list = (dailyRate?: number) => [
      { contractItemId: s.measured.id, plannedQuantity: 600 },
      { contractItemId: s.spare.id, plannedQuantity: 1850, dailyRate },
    ];

    const written = await s.as(() => repository.replaceShares(s.organizationId, s.task.id, list(250.5)));
    expect(written.find((share) => share.contractItemId === s.spare.id)?.dailyRate).toBe(250.5);
    expect(written.find((share) => share.contractItemId === s.measured.id)?.dailyRate).toBeNull();

    const dropped = await s.as(() => repository.replaceShares(s.organizationId, s.task.id, list()));
    expect(dropped.find((share) => share.contractItemId === s.spare.id)?.dailyRate).toBeNull();

    await expect(
      h.base.taskContractItem.update({ where: { id: s.share.id }, data: { dailyRate: 0 } }),
    ).rejects.toThrow(/ck_task_contract_items_daily_rate_positive/);
  });

  it('freezes the price and the quantity of a measured item, and keeps a measured share', async () => {
    const s = await aSchedule();

    expect(await s.as(() => repository.updateItem(s.organizationId, s.measured.id, { unitPrice: 1 }, true))).toBeNull();
    expect((await h.base.contractItem.findUniqueOrThrow({ where: { id: s.measured.id } })).unitPrice).toBe(42_000n);
    await expect(s.as(() => repository.replaceShares(s.organizationId, s.task.id, []))).rejects.toBeInstanceOf(
      ShareMeasuredException,
    );
    expect(await s.as(() => repository.deleteItem(s.measured.id))).toBe('linked');
  });

  it('refuses, once the worksite is completed: a quantity, an item, a change of the shares', async () => {
    const s = await aSchedule();
    await h.base.worksite.update({ where: { id: s.worksite.id }, data: { status: WorksiteStatus.COMPLETED } });

    await expect(s.as(() => repository.recordQuantity(s.organizationId, s.share, entry, s.author))).rejects.toBeInstanceOf(
      WorksiteCompletedException,
    );
    await expect(
      s.as(() => repository.createItem(s.organizationId, s.worksite.id, { number: '9.9', label: 'x', unit: 'u', contractQuantity: 1 })),
    ).rejects.toBeInstanceOf(ScheduleClosedException);
    await expect(
      s.as(() => repository.replaceShares(s.organizationId, s.task.id, [{ contractItemId: s.measured.id, plannedQuantity: 1 }])),
    ).rejects.toEqual(new ScheduleClosedException('items'));
    expect((await h.base.taskContractItem.findUniqueOrThrow({ where: { id: s.share.id } })).plannedQuantity.toNumber()).toBe(600);
  });

  it('refuses a list naming an item deleted since it was checked', async () => {
    const s = await aSchedule();
    await h.base.contractItem.update({ where: { id: s.spare.id }, data: { deletedAt: new Date() } });

    await expect(
      s.as(() =>
        repository.replaceShares(s.organizationId, s.task.id, [
          { contractItemId: s.measured.id, plannedQuantity: 600 },
          { contractItemId: s.spare.id, plannedQuantity: 1 },
        ]),
      ),
    ).rejects.toBeInstanceOf(ContractItemRemovedException);
  });

  it('writes two lists sent at once on one task one after the other — ten times, never a deadlock', async () => {
    const s = await aSchedule();
    // Each list adds an item of its own: two new shares, each holding the
    // task through its foreign key — the case that deadlocked.
    const others = await Promise.all(
      ['5.1', '5.2'].map((number, index) =>
        h.base.contractItem.create({
          data: {
            organizationId: s.organizationId,
            worksiteId: s.worksite.id,
            number,
            label: number,
            unit: 'u',
            unitPrice: 1n,
            contractQuantity: 10,
            position: 10 + index,
          },
        }),
      ),
    );
    const only = [{ contractItemId: s.measured.id, plannedQuantity: 600 }];

    for (let round = 0; round < 10; round += 1) {
      await s.as(() => repository.replaceShares(s.organizationId, s.task.id, only));
      const results = await Promise.allSettled(
        others.map((other) =>
          s.as(() =>
            repository.replaceShares(s.organizationId, s.task.id, [...only, { contractItemId: other.id, plannedQuantity: 1 }]),
          ),
        ),
      );
      expect(results.map((result) => (result.status === 'rejected' ? String(result.reason) : 'ok'))).toEqual(['ok', 'ok']);
      // One list or the other, whole — never both added.
      expect(await h.base.taskContractItem.count({ where: { taskId: s.task.id } })).toBe(2);
    }
  });

  it('records a quantity and changes a list at once on one task, without a deadlock', async () => {
    const s = await aSchedule();

    for (let round = 0; round < 10; round += 1) {
      const results = await Promise.allSettled([
        s.as(() => repository.recordQuantity(s.organizationId, s.share, entry, s.author)),
        s.as(() =>
          repository.replaceShares(s.organizationId, s.task.id, [
            { contractItemId: s.measured.id, plannedQuantity: 600 },
            { contractItemId: s.spare.id, plannedQuantity: round + 1 },
          ]),
        ),
      ]);
      expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    }
  });

  /** Sessions of this database waiting on a row lock right now. */
  async function lockWaits(): Promise<number> {
    const [row] = await h.base.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS "n" FROM pg_stat_activity WHERE "datname" = current_database() AND "wait_event_type" = 'Lock'`;
    return row?.n ?? 0;
  }

  it('changes no price under a first entry: the entry waits for the price, or the price is refused — ten times', async () => {
    const s = await aSchedule();

    for (let round = 0; round < 10; round += 1) {
      const item = await h.base.contractItem.create({
        data: {
          organizationId: s.organizationId,
          worksiteId: s.worksite.id,
          number: `9.${round}`,
          label: `Article 9.${round}`,
          unit: 'm3',
          unitPrice: 42_000n,
          contractQuantity: 1000,
          position: 10 + round,
        },
      });
      const link = await h.base.taskContractItem.create({
        data: { organizationId: s.organizationId, taskId: s.task.id, contractItemId: item.id, plannedQuantity: 100 },
      });
      const share = { ...s.share, id: link.id, contractItemId: item.id };
      const finished: string[] = [];

      // A list written on another task holds the item a moment, as replaceShares does.
      let release!: () => void;
      let holding = false;
      const held = h.base.$transaction(
        async (other) => {
          await other.$queryRaw`SELECT 1 FROM "public"."contract_items" WHERE "id" = ${item.id}::uuid FOR SHARE`;
          holding = true;
          await new Promise<void>((resolve) => (release = resolve));
        },
        { timeout: 20_000 },
      );
      await vi.waitFor(() => expect(holding).toBe(true));

      const price = s.as(() => repository.updateItem(s.organizationId, item.id, { unitPrice: 50_000 }, true)).then((updated) => {
        finished.push('price');
        return updated;
      });
      await vi.waitFor(async () => expect(await lockWaits()).toBeGreaterThanOrEqual(1));
      const recorded = s.as(() => repository.recordQuantity(s.organizationId, share, entry, s.author)).then(() => {
        finished.push('entry');
      });
      // The entry goes as far as it may: to its end, or to a lock.
      await vi.waitFor(async () => expect(finished.includes('entry') || (await lockWaits()) >= 2).toBe(true));
      release();
      await held;
      const [updated] = await Promise.all([price, recorded]);

      const stored = await h.base.contractItem.findUniqueOrThrow({ where: { id: item.id } });
      if (updated === null) {
        expect(stored.unitPrice).toBe(42_000n);
      } else {
        // Changed: then before any entry — the entry waited for it.
        expect(finished).toEqual(['price', 'entry']);
        expect(stored.unitPrice).toBe(50_000n);
      }
    }
  }, 60_000);

  describe('an import, through its controller, a real file and a real request', () => {
    const app = Fastify();
    const gate = new ContractImportGate();
    const handler = new ImportContractItemsHandler(repository, new XlsxSheetReader(), gate);
    const bus = { execute: (command: ImportContractItemsCommand) => handler.execute(command) };
    const controller = new ContractImportController(bus as unknown as CommandBus, {} as QueryBus, gate);
    let target: { organizationId: string; worksiteId: string; accountId: string } | undefined;

    afterAll(() => app.close());

    async function upload(bytes: Uint8Array) {
      if (!app.hasRoute({ method: 'POST', url: '/import' })) {
        await app.register(multipart, { limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 1, parts: 2 } });
        app.post('/import', async (request, reply) => {
          const { organizationId, worksiteId, accountId } = target!;
          const grant = { accesses: [{ permissions: [Permission.CONTRACT_MANAGE, Permission.BUDGET_READ], allWorksites: true, worksiteIds: [] }] };
          try {
            const result = await h.as(organizationId, () =>
              controller.import(accountId, organizationId, grant, worksiteId, {}, request as never),
            );
            return reply.send(result);
          } catch (error) {
            if (error instanceof DomainException) {
              return reply.status(409).send({ errors: error.fieldErrors });
            }
            throw error;
          }
        });
        await app.ready();
      }
      const boundary = '----chantia-int';
      const payload = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="bordereau.xlsx"\r\nContent-Type: application/octet-stream\r\n\r\n`,
        ),
        Buffer.from(bytes),
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      return app.inject({
        method: 'POST',
        url: '/import',
        payload,
        headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      });
    }

    const file = xlsx([
      ['N°', 'Désignation', 'Unité', 'Quantité', 'Prix unitaire'],
      ['4.1', 'Enduit superficiel', 'm2', 1200, 3.5],
    ]);

    it('imports into an open worksite, and refuses a completed one, with nothing written', async () => {
      const s = await aSchedule();
      const { accounts } = await h.company([{ role: UserRole.ADMIN }]);
      target = { organizationId: s.organizationId, worksiteId: s.worksite.id, accountId: accounts[0]!.id };

      const open = await upload(file);
      expect(open.json()).toEqual({ created: 1, sections: 0 });

      await h.base.worksite.update({ where: { id: s.worksite.id }, data: { status: WorksiteStatus.COMPLETED } });
      const closed = await upload(xlsx([
        ['N°', 'Désignation', 'Unité', 'Quantité'],
        ['4.2', 'Bicouche', 'm2', 800],
      ]));
      expect(closed.statusCode).toBe(409);
      expect(closed.json().errors).toEqual([expect.objectContaining({ field: 'file', code: 'form.errors.scheduleClosed' })]);
      expect(await h.base.contractItem.count({ where: { worksiteId: s.worksite.id, number: '4.2' } })).toBe(0);
    });

    it('takes again the number of a deleted item', async () => {
      const s = await aSchedule();
      const { accounts } = await h.company([{ role: UserRole.ADMIN }]);
      target = { organizationId: s.organizationId, worksiteId: s.worksite.id, accountId: accounts[0]!.id };
      await h.base.contractItem.update({ where: { id: s.spare.id }, data: { deletedAt: new Date() } });

      const again = await upload(xlsx([
        ['N°', 'Désignation', 'Unité', 'Quantité'],
        ['3.2', 'Article 3.2, repris', 'm3', 10],
      ]));

      expect(again.json()).toEqual({ created: 1, sections: 0 });
    });
  });
});
