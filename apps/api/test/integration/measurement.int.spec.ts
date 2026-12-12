import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { MeasurementStatus, Permission, PRESET_PROFILES, SignatureMode, UserRole, visibleStatuses } from '@chantia/shared';
import { AccessRepository } from '../../src/app/access/infrastructure/access.repository';
import { ContractRepository } from '../../src/app/contract/infrastructure/contract.repository';
import {
  InvalidPeriodEndException,
  MeasurementBelowZeroException,
  MeasurementNoteRequiredException,
  MeasurementStatementOpenException,
  MeasurementStatusException,
} from '../../src/app/measurement/domain/measurement.exceptions';
import { MeasurementRepository } from '../../src/app/measurement/infrastructure/measurement.repository';
import { ResourceNotFoundException } from '../../src/app/shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '../../src/app/shared/domain/exceptions/stale-edit.exception';
import { DEMO_ORGANIZATION_ID } from '@chantia/shared';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { atOnce, harness, ROUNDS } from './harness';
import { User } from '../../src/identity/domain/entities/user.entity';

/**
 * Measurement statements on a real Postgres: periods that follow one another
 * under the worksite's lock, proposals that are a cumulative — so that a
 * correction made after a signature shows, by itself, in the next statement,
 * a cut included — and a signed statement the database itself keeps frozen.
 */
const ALL = visibleStatuses(false);
const OUTSIDE = visibleStatuses(true);

describe('measurement statements, on a real database', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());
  const contract = new ContractRepository(h.prisma);
  const statements = new MeasurementRepository(h.prisma);

  /**
   * A company with a worksite started on 1 November, two items on one task,
   * and what was done: 300 then 500 of the first, 200 of the second.
   */
  async function aSite(given?: string) {
    // The demo's company has a fixed id: made here, with no account.
    const { organizationId, accounts } = given
      ? await h.base.organization.create({ data: { id: given, name: 'Démo' } }).then(async () => {
          // One account, as the feed's author must be one (fk_activity_events_app_users).
          const account = await h.as(given, () =>
            h.users.save(
              User.create({
                id: randomUUID(),
                organizationId: given,
                email: `${randomUUID().slice(0, 8)}@demo.int.test`,
                passwordHash: 'scrypt$test',
                firstName: 'Amel',
                lastName: 'Ben Salah',
                role: UserRole.ADMIN,
                active: true,
                joinedAt: new Date(),
              }),
            ),
          );
          return { organizationId: given, accounts: [{ id: account.id }] };
        })
      : await h.company([{ role: UserRole.ADMIN }]);
    const db = h.base;
    const worksite = await db.worksite.create({
      data: {
        organizationId,
        code: `RN-${randomUUID().slice(0, 6)}`,
        name: 'RN7',
        status: 'in_progress',
        plannedStartDate: new Date('2026-11-01T00:00:00Z'),
      },
    });
    const task = await db.worksiteTask.create({
      data: { organizationId, worksiteId: worksite.id, level: 'task', label: 'Chaussée', sortOrder: 1 },
    });
    const item = (number: string, position: number) =>
      db.contractItem.create({
        data: { organizationId, worksiteId: worksite.id, number, label: `Article ${number}`, unit: 'm3', unitPrice: 42_000n, contractQuantity: 1000, position },
      });
    const [base, wearing] = [await item('3.1', 1), await item('3.2', 2)];
    const as = <T>(work: () => Promise<T>) => h.as(organizationId, work);
    const shareOf = async (contractItemId: string) => {
      const share = await db.taskContractItem.create({ data: { organizationId, taskId: task.id, contractItemId, plannedQuantity: 1000 } });
      return { id: share.id, taskId: task.id, contractItemId, worksiteId: worksite.id, worksiteCompleted: false, worksiteStartsOn: '2026-11-01' };
    };
    const [baseShare, wearingShare] = [await shareOf(base.id), await shareOf(wearing.id)];
    const admin = accounts[0]!.id;
    const record = (share: typeof baseShare, doneOn: string, quantity: number) =>
      as(() => contract.recordQuantity(organizationId, share, { doneOn, quantity, pkStartM: null, pkEndM: null, note: null }, admin));
    await record(baseShare, '2026-11-05', 300);
    await record(baseShare, '2026-11-20', 500);
    const wearingEntry = await record(wearingShare, '2026-11-10', 200);
    const writer = { id: admin, label: 'Amel Ben Salah' };
    /** Submitted, then signed on paper: the way 4a signs. */
    const signed = async (periodEnd: string) => {
      const drawn = await as(() => statements.create(organizationId, worksite.id, periodEnd, writer));
      const submitted = await as(() => statements.submit(organizationId, drawn.id, drawn.version));
      return as(() =>
        statements.signOffline(organizationId, submitted.id, submitted.version, writer, { signerName: 'Sami Trabelsi', reason: 'visé sur papier' }),
      );
    };
    const line = (statement: { lines?: { number: string }[] }, number: string) => statement.lines?.find((l) => l.number === number);
    return { organizationId, worksite, base, wearing, wearingEntry, wearingShare, as, writer, signed, line, record };
  }

  it('draws statements up one after the other: numbered, each from the day after the last, one open at a time', async () => {
    const s = await aSite();
    const first = await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-15', s.writer));
    expect(first).toMatchObject({ number: 1, periodStart: '2026-11-01', periodEnd: '2026-11-15', status: MeasurementStatus.DRAFT, version: 1 });
    // What was done to its end: 300 of 3.1 (the 500 came later), 200 of 3.2.
    expect(first.lines).toEqual([
      expect.objectContaining({ number: '3.1', label: 'Article 3.1', unit: 'm3', proposedQuantity: 300, quantity: 300, note: null }),
      expect.objectContaining({ number: '3.2', proposedQuantity: 200, quantity: 200, note: null }),
    ]);
    await expect(s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-30', s.writer))).rejects.toBeInstanceOf(
      MeasurementStatementOpenException,
    );

    const submitted = await s.as(() => statements.submit(s.organizationId, first.id, first.version));
    await s.as(() => statements.signOffline(s.organizationId, first.id, submitted.version, s.writer, { signerName: 'Sami Trabelsi', reason: 'papier' }));

    await expect(s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-15', s.writer))).rejects.toBeInstanceOf(
      InvalidPeriodEndException,
    );
    await expect(s.as(() => statements.create(s.organizationId, s.worksite.id, '2999-01-01', s.writer))).rejects.toBeInstanceOf(
      InvalidPeriodEndException,
    );
    const second = await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-30', s.writer));
    expect(second).toMatchObject({ number: 2, periodStart: '2026-11-16', periodEnd: '2026-11-30' });
    // Cumulative, less what the first kept: 800 − 300 of 3.1; nothing new of 3.2, so no line.
    expect(second.lines).toEqual([expect.objectContaining({ number: '3.1', proposedQuantity: 500, quantity: 500 })]);
  });

  it('ends a period on tomorrow’s day in Tunis at the latest, from midnight there', async () => {
    const s = await aSite();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-04T23:30:00.000Z') });
    try {
      await expect(s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-12-07', s.writer))).rejects.toBeInstanceOf(InvalidPeriodEndException);
      expect((await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-12-06', s.writer))).periodEnd).toBe('2026-12-06');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a cut made after a signature in the next statement, as a deduction that says why — never below nothing', async () => {
    const s = await aSite();
    const first = await s.signed('2026-11-15');
    expect(s.line(first, '3.2')).toMatchObject({ quantity: 200 });

    // 200 of 3.2 was in fact 150: corrected after the first was signed.
    await s.as(() =>
      contract.correctQuantity(
        s.organizationId,
        { id: s.wearingEntry.id, taskId: s.wearingShare.taskId, worksiteCompleted: false, worksiteStartsOn: '2026-11-01' },
        { doneOn: '2026-11-10', quantity: 150, pkStartM: null, pkEndM: null, reason: 'métré contradictoire' },
        s.writer,
      ),
    );
    const second = await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-30', s.writer));
    expect(s.line(second, '3.2')).toMatchObject({ proposedQuantity: -50, quantity: -50, note: null });

    // Left as proposed, a deduction does not go out without its reason.
    await expect(s.as(() => statements.submit(s.organizationId, second.id, second.version))).rejects.toBeInstanceOf(
      MeasurementNoteRequiredException,
    );
    await expect(
      s.as(() => statements.adjustLine(s.organizationId, second.id, s.wearing.id, { version: second.version, quantity: -50, note: null })),
    ).rejects.toBeInstanceOf(MeasurementNoteRequiredException);
    // The first kept 200: taking back 250 would keep less than nothing.
    await expect(
      s.as(() => statements.adjustLine(s.organizationId, second.id, s.wearing.id, { version: second.version, quantity: -250, note: 'trop' })),
    ).rejects.toBeInstanceOf(MeasurementBelowZeroException);

    const noted = await s.as(() =>
      statements.adjustLine(s.organizationId, second.id, s.wearing.id, { version: second.version, quantity: -50, note: 'reprise du 10 novembre' }),
    );
    expect(noted.version).toBe(second.version + 1);
    const submitted = await s.as(() => statements.submit(s.organizationId, second.id, noted.version));
    expect(s.line(submitted, '3.2')).toMatchObject({ proposedQuantity: -50, quantity: -50, note: 'reprise du 10 novembre' });

    // The first did not move; both together keep what was done.
    const firstAgain = await s.as(() => statements.find(first.id, ALL));
    expect(s.line(firstAgain!, '3.2')).toMatchObject({ quantity: 200 });
    const kept = await h.base.measurementLine.aggregate({ where: { contractItemId: s.wearing.id }, _sum: { quantity: true } });
    expect(kept._sum.quantity?.toNumber()).toBe(150);
  });

  it('keeps a signed statement and its lines frozen in the database, whoever writes — only a technical column moves', async () => {
    const s = await aSite();
    const signed = await s.signed('2026-11-15');
    const frozen = /is signed/;
    const db = h.base;

    for (const data of [
      { status: 'draft' as const },
      { status: 'submitted' as const },
      { periodEnd: new Date('2026-11-14T00:00:00Z') },
      { signerName: 'Quelqu’un d’autre' },
      { signatureMode: 'external' as const },
      { version: signed.version + 1 },
      { returnReason: 'rouvert' },
      { returnerLabel: 'Quelqu’un' },
      { engineerReturn: true },
    ]) {
      await expect(db.measurementStatement.update({ where: { id: signed.id }, data })).rejects.toThrow(frozen);
    }
    await expect(db.measurementStatement.delete({ where: { id: signed.id } })).rejects.toThrow(frozen);
    await expect(db.measurementStatement.update({ where: { id: signed.id }, data: { updatedAt: new Date() } })).resolves.toBeDefined();

    const line = await db.measurementLine.findFirstOrThrow({ where: { statementId: signed.id } });
    await expect(db.measurementLine.update({ where: { id: line.id }, data: { quantity: 1 } })).rejects.toThrow(frozen);
    await expect(db.measurementLine.update({ where: { id: line.id }, data: { note: 'après coup' } })).rejects.toThrow(frozen);
    await expect(db.measurementLine.delete({ where: { id: line.id } })).rejects.toThrow(frozen);
    await expect(
      db.measurementLine.create({
        data: { organizationId: s.organizationId, statementId: signed.id, contractItemId: line.contractItemId === s.base.id ? s.wearing.id : s.base.id, proposedQuantity: 0, quantity: 1, note: 'ajout' },
      }),
    ).rejects.toThrow(frozen);
    await expect(db.measurementLine.update({ where: { id: line.id }, data: { updatedAt: new Date() } })).resolves.toBeDefined();

    const after = await s.as(() => statements.find(signed.id, ALL));
    expect(after).toMatchObject({ status: MeasurementStatus.SIGNED, signatureMode: SignatureMode.OFFLINE, signerName: 'Sami Trabelsi', recordedByLabel: 'Amel Ben Salah' });
    expect(after!.lines).toEqual(signed.lines);
  });

  it('refuses a write from an older reading, and an action the status does not fit', async () => {
    const s = await aSite();
    const drawn = await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-15', s.writer));
    const adjusted = await s.as(() =>
      statements.adjustLine(s.organizationId, drawn.id, s.base.id, { version: drawn.version, quantity: 280, note: 'métré' }),
    );
    await expect(s.as(() => statements.submit(s.organizationId, drawn.id, drawn.version))).rejects.toBeInstanceOf(StaleEditException);
    await expect(
      s.as(() => statements.signOffline(s.organizationId, drawn.id, adjusted.version, s.writer, { signerName: 'X', reason: 'y' })),
    ).rejects.toBeInstanceOf(MeasurementStatusException);
    await expect(s.as(() => statements.takeBack(s.organizationId, drawn.id, adjusted.version, { reason: 'non', returner: s.writer, byEngineer: false }))).rejects.toBeInstanceOf(
      MeasurementStatusException,
    );
    // An item of another worksite, or none: not found.
    await expect(
      s.as(() => statements.adjustLine(s.organizationId, drawn.id, randomUUID(), { version: adjusted.version, quantity: 1, note: 'x' })),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('takes a submitted statement back to draft: the adjusted lines stay, the others follow the entries again', async () => {
    const s = await aSite();
    const drawn = await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-15', s.writer));
    const adjusted = await s.as(() =>
      statements.adjustLine(s.organizationId, drawn.id, s.base.id, { version: drawn.version, quantity: 280, note: 'métré' }),
    );
    const submitted = await s.as(() => statements.submit(s.organizationId, drawn.id, adjusted.version));
    // Recorded after the submission, within its period: it waits for the draft again.
    await s.record(s.wearingShare, '2026-11-12', 40);
    expect(s.line((await s.as(() => statements.find(drawn.id, ALL)))!, '3.2')).toMatchObject({ quantity: 200 });

    const back = await s.as(() => statements.takeBack(s.organizationId, drawn.id, submitted.version, { reason: 'quantités à revoir', returner: s.writer, byEngineer: false }));
    expect(back).toMatchObject({
      status: MeasurementStatus.DRAFT,
      returnReason: 'quantités à revoir',
      returnedByLabel: 'Amel Ben Salah',
      returnedByEngineer: false,
      submittedAt: null,
    });
    expect(s.line(back, '3.1')).toMatchObject({ proposedQuantity: 300, quantity: 280, note: 'métré' });
    expect(s.line(back, '3.2')).toMatchObject({ proposedQuantity: 240, quantity: 240, note: null });
  });

  it('gives one number to one statement when two are drawn up at once', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const s = await aSite();
      const results = await atOnce([
        () => s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-15', s.writer)),
        () => s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-20', s.writer)),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      const refused = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
      expect(refused.reason).toBeInstanceOf(MeasurementStatementOpenException);
      expect(await h.base.measurementStatement.count({ where: { worksiteId: s.worksite.id } })).toBe(1);
    }
  });

  it('takes statements on a completed worksite: the final account comes after the end', async () => {
    const s = await aSite();
    await h.base.worksite.update({ where: { id: s.worksite.id }, data: { status: 'completed' } });
    await expect(s.signed('2026-11-30')).resolves.toMatchObject({ number: 1, status: MeasurementStatus.SIGNED });
  });

  it('lets no company reach another’s statements, nor draw one up on its worksite', async () => {
    const theirs = await aSite();
    const drawn = await theirs.as(() => statements.create(theirs.organizationId, theirs.worksite.id, '2026-11-15', theirs.writer));
    const { organizationId: mine, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const as = <T>(work: () => Promise<T>) => h.as(mine, work);
    const me = { id: accounts[0]!.id, label: 'Karim Jaziri' };

    expect(await as(() => statements.find(drawn.id, ALL))).toBeNull();
    expect(await as(() => statements.list(theirs.worksite.id, ALL))).toEqual([]);
    await expect(as(() => statements.create(mine, theirs.worksite.id, '2026-11-30', me))).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(as(() => statements.submit(mine, drawn.id, drawn.version))).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(as(() => statements.deleteDraft(mine, drawn.id, drawn.version))).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(await h.base.measurementStatement.findUniqueOrThrow({ where: { id: drawn.id } })).toMatchObject({ status: 'draft', version: 1 });
  });

  it('gives every company the maître d’œuvre’s profile once, found again by its key — a renamed one is not doubled, a name taken is left alone', async () => {
    const preset = PRESET_PROFILES[0]!;
    const access = new AccessRepository(h.prisma);
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }]);
    const user = { id: accounts[0]!.id, organizationId, role: UserRole.ADMIN };
    const engineer = await h.base.accessProfile.findFirstOrThrow({ where: { organizationId, presetKey: 'engineer' } });
    expect(engineer).toMatchObject({ name: "Maître d'œuvre", isAdmin: false, baseKey: null });
    expect(engineer.permissions).toEqual([Permission.WORKSITE_READ, Permission.MEASUREMENT_READ, Permission.MEASUREMENT_SIGN]);
    expect(preset.permissions).not.toContain(Permission.MEASUREMENT_MANAGE);

    await h.base.accessProfile.update({ where: { id: engineer.id }, data: { name: 'MOE' } });
    await h.as(organizationId, () => access.syncFromRole(user));
    expect(await h.base.accessProfile.count({ where: { organizationId, presetKey: 'engineer' } })).toBe(1);
    expect(await h.base.accessProfile.count({ where: { organizationId, name: "Maître d'œuvre" } })).toBe(0);

    // A company that already named a profile so keeps its own.
    const other = randomUUID();
    await h.base.organization.create({ data: { id: other, name: `Test ${other.slice(0, 8)}` } });
    await h.base.accessProfile.create({ data: { organizationId: other, name: "Maître d'œuvre", permissions: [Permission.WORKSITE_READ] } });
    await h.as(other, () => access['ensureBaseProfiles'](other));
    await h.as(other, () => access['ensureBaseProfiles'](other));
    expect(await h.base.accessProfile.count({ where: { organizationId: other, presetKey: { not: null } } })).toBe(0);
    expect(await h.base.accessProfile.count({ where: { organizationId: other, baseKey: { not: null } } })).toBe(3); // no Ouvrier (PO, 2026-12-11)
    const named = await h.base.accessProfile.findMany({ where: { organizationId: other, name: "Maître d'œuvre" } });
    expect(named).toHaveLength(1);
    expect(named[0]).toMatchObject({ presetKey: null, permissions: [Permission.WORKSITE_READ] });
  });

  it('adds to the base project-lead profile the measurement rights it lacks — once each, whatever it already holds', async () => {
    const migration = readFileSync(join(__dirname, '../../prisma/migrations/20261209090000_measurement_statements/migration.sql'), 'utf8');
    const update = migration.slice(migration.lastIndexOf('UPDATE "public"."access_profiles"'));
    const profiles = async (...held: string[][]) => {
      const ids: string[] = [];
      for (const permissions of held) {
        const organizationId = randomUUID();
        await h.base.organization.create({ data: { id: organizationId, name: `Test ${organizationId.slice(0, 8)}` } });
        const row = await h.base.accessProfile.create({ data: { organizationId, name: 'Chef de projet', permissions, baseKey: 'site_manager' } });
        ids.push(row.id);
      }
      return ids;
    };
    const [none, readOnly, manageOnly, both] = await profiles(
      ['worksite:read'],
      ['worksite:read', 'measurement:read'],
      ['measurement:manage', 'worksite:read'],
      ['measurement:read', 'measurement:manage'],
    );
    const before = (await h.base.accessProfile.findUniqueOrThrow({ where: { id: both! } })).updatedAt;

    // Twice: a migration run again changes nothing more.
    await h.base.$executeRawUnsafe(update);
    await h.base.$executeRawUnsafe(update);

    const held = async (id: string) => (await h.base.accessProfile.findUniqueOrThrow({ where: { id } })).permissions;
    expect(await held(none!)).toEqual(['worksite:read', 'measurement:read', 'measurement:manage']);
    expect(await held(readOnly!)).toEqual(['worksite:read', 'measurement:read', 'measurement:manage']);
    expect(await held(manageOnly!)).toEqual(['measurement:manage', 'worksite:read', 'measurement:read']);
    expect(await held(both!)).toEqual(['measurement:read', 'measurement:manage']);
    expect((await h.base.accessProfile.findUniqueOrThrow({ where: { id: both! } })).updatedAt).toEqual(before);
  });

  it('lets the demo be reset with a signed statement in it — the purge opens that company’s rows, and no other’s', async () => {
    const other = await aSite();
    const otherSigned = await other.signed('2026-11-15');
    // The door named for another company opens nothing here.
    await expect(
      h.base.$transaction([
        h.base.$executeRaw`SELECT set_config('chantia.purge_org', ${DEMO_ORGANIZATION_ID}, true)`,
        h.base.$executeRaw`DELETE FROM measurement_statements WHERE id = ${otherSigned.id}::uuid`,
      ]),
    ).rejects.toThrow(/signed/);
    // Named for that company itself, in its own transaction: the door is the demo's alone.
    await expect(
      h.base.$transaction([
        h.base.$executeRaw`SELECT set_config('chantia.purge_org', ${other.organizationId}, true)`,
        h.base.$executeRaw`DELETE FROM measurement_statements WHERE id = ${otherSigned.id}::uuid`,
      ]),
    ).rejects.toThrow(/signed/);
    await expect(
      h.base.$transaction([
        h.base.$executeRaw`SELECT set_config('chantia.purge_org', ${other.organizationId}, true)`,
        h.base.$executeRaw`DELETE FROM measurement_lines WHERE statement_id = ${otherSigned.id}::uuid`,
      ]),
    ).rejects.toThrow(/signed/);
    // Named for this company, in a transaction now ended: closed again.
    await h.base.$transaction([h.base.$executeRaw`SELECT set_config('chantia.purge_org', ${other.organizationId}, true)`]);
    await expect(h.base.$executeRaw`DELETE FROM measurement_statements WHERE id = ${otherSigned.id}::uuid`).rejects.toThrow(/signed/);
    await expect(h.base.$executeRaw`DELETE FROM measurement_lines WHERE statement_id = ${otherSigned.id}::uuid`).rejects.toThrow(/signed/);

    const demo = await aSite(DEMO_ORGANIZATION_ID);
    const signed = await demo.signed('2026-11-15');
    await demo.as(() => statements.create(demo.organizationId, demo.worksite.id, '2026-11-30', demo.writer));
    // A month of pay closed while testing: frozen, and holding its worker and its task.
    const org = DEMO_ORGANIZATION_ID;
    const worker = await h.base.worker.create({ data: { organizationId: org, name: 'Zied' } });
    const task = await h.base.worksiteTask.create({ data: { organizationId: org, worksiteId: demo.worksite.id, level: 'task', label: 'Bordures', sortOrder: 99 } });
    await h.base.payrollMonth.create({
      data: {
        organizationId: org,
        month: '2026-10',
        closedAt: new Date(),
        // The demo's company has no account: closed by no one, as once its closer is erased.
        closedById: null,
        lines: { create: [{ organizationId: org, workerId: worker.id, workerName: 'Zied', presentDays: 1, hours: 8, extraHours: 0, gross: 1n, lumpSums: 0n, reimbursements: 0n, advances: 0n, carriedOwed: 0n, regularization: 0n, net: 1n, owedNext: 0n, unvalidatedDays: 0, unratedDays: 0, pendingLumpSumTasks: 0 }] },
        lumpSums: { create: [{ organizationId: org, workerId: worker.id, taskId: task.id, taskLabel: 'Bordures', worksiteName: 'RN7', completedOn: new Date('2026-10-20T00:00:00Z'), amount: 1n }] },
        regularizations: { create: [{ workerId: worker.id, sourceMonth: '2026-09', amount: -1n }] },
      },
    });

    // A day of the demonstration corrected: its history names a line — the purge takes it all the same.
    const corrected = await h.base.timesheet.create({ data: { organizationId: org, worksiteId: demo.worksite.id, workerId: worker.id, taskId: task.id, date: new Date('2026-10-20T00:00:00Z'), hoursWorked: 8, present: true } });
    await h.base.timesheetCorrection.create({
      data: { organizationId: org, timesheetId: corrected.id, correctedById: demo.writer.id, correctedByLabel: 'Demo', previousPresent: true, previousHours: 4, previousTaskId: task.id, present: true, hours: 8, taskId: task.id, reason: 'x' },
    });

    await reset(h.base);

    expect(await h.base.payrollMonth.count({ where: { organizationId: org } })).toBe(0);
    expect(await h.base.payrollMonthRegularization.count({ where: { organizationId: org } })).toBe(0);
    expect(await h.base.timesheetCorrection.count({ where: { organizationId: org } })).toBe(0);

    expect(await h.base.measurementStatement.count({ where: { organizationId: DEMO_ORGANIZATION_ID } })).toBe(0);
    expect(await h.base.measurementLine.count({ where: { statementId: signed.id } })).toBe(0);
    expect(await h.base.organization.count({ where: { id: DEMO_ORGANIZATION_ID } })).toBe(0);
    // The other company's signed statement is untouched, lines and all.
    expect(await h.base.measurementStatement.findUnique({ where: { id: otherSigned.id } })).toMatchObject({ status: MeasurementStatus.SIGNED });
    expect(await h.base.measurementLine.count({ where: { statementId: otherSigned.id } })).toBe(otherSigned.lines!.length);
  });

  it('refuses a period that ends before the worksite starts — or before 2000 when it has no start — as a refusal, not a failure', async () => {
    const s = await aSite();
    await expect(s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-10-31', s.writer))).rejects.toBeInstanceOf(
      InvalidPeriodEndException,
    );
    const bare = await h.base.worksite.create({
      data: { organizationId: s.organizationId, code: `NS-${randomUUID().slice(0, 6)}`, name: 'Sans date', status: 'in_progress' },
    });
    for (const periodEnd of ['0000-01-01', '0001-01-01', '1999-12-31']) {
      await expect(s.as(() => statements.create(s.organizationId, bare.id, periodEnd, s.writer))).rejects.toBeInstanceOf(
        InvalidPeriodEndException,
      );
    }
    const first = await s.as(() => statements.create(s.organizationId, bare.id, '2000-01-01', s.writer));
    expect(first).toMatchObject({ periodStart: '2000-01-01', periodEnd: '2000-01-01' });
  });

  it('keeps the purge door the demo’s alone in the function the database runs', async () => {
    const [{ definition }] = await h.base.$queryRaw<{ definition: string }[]>`
      SELECT pg_get_functiondef('public.purging_organization(uuid)'::regprocedure) AS definition`;
    expect(definition.toLowerCase()).toContain(`org = '${DEMO_ORGANIZATION_ID}'::uuid`);
    expect(definition).toContain('chantia.purge_org');
  });
  it('lets the engineer sign a submitted statement in their own name, as the engineer’s signature — frozen like any other', async () => {
    const s = await aSite();
    const engineer = { id: randomUUID(), label: 'Nadia Gharbi' };
    const drawn = await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-15', s.writer));
    const submitted = await s.as(() => statements.submit(s.organizationId, drawn.id, drawn.version));

    const signed = await s.as(() => statements.signExternal(s.organizationId, drawn.id, submitted.version, engineer));
    expect(signed).toMatchObject({
      status: MeasurementStatus.SIGNED,
      signatureMode: SignatureMode.EXTERNAL,
      signerName: 'Nadia Gharbi',
      signatureReason: null,
      recordedByLabel: null,
    });
    expect(await h.base.measurementStatement.findUniqueOrThrow({ where: { id: drawn.id } })).toMatchObject({
      signedById: engineer.id,
      signedByLabel: 'Nadia Gharbi',
      signerName: null,
    });
    await expect(h.base.measurementStatement.update({ where: { id: drawn.id }, data: { signedByLabel: 'X' } })).rejects.toThrow(/is signed/);
    // Signed once: not twice.
    await expect(s.as(() => statements.signExternal(s.organizationId, drawn.id, signed.version, engineer))).rejects.toBeInstanceOf(
      MeasurementStatusException,
    );
  });

  it('shows an outside party no draft — not in the list, not by its id, not through a signature or a refusal', async () => {
    const s = await aSite();
    const engineer = { id: randomUUID(), label: 'Nadia Gharbi' };
    const first = await s.signed('2026-11-10');
    const draft = await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-15', s.writer));

    expect((await s.as(() => statements.list(s.worksite.id, OUTSIDE))).map((one) => one.id)).toEqual([first.id]);
    expect((await s.as(() => statements.list(s.worksite.id, ALL))).map((one) => one.id)).toEqual([draft.id, first.id]);
    expect(await s.as(() => statements.find(draft.id, OUTSIDE))).toBeNull();
    await expect(s.as(() => statements.find(first.id, OUTSIDE))).resolves.toMatchObject({ id: first.id });
    // A draft is not found, rather than refused for its status: nothing tells it is there.
    await expect(s.as(() => statements.signExternal(s.organizationId, draft.id, draft.version, engineer))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
    await expect(
      s.as(() => statements.takeBack(s.organizationId, draft.id, draft.version, { reason: 'non', returner: engineer, byEngineer: true })),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);

    const submitted = await s.as(() => statements.submit(s.organizationId, draft.id, draft.version));
    await expect(s.as(() => statements.find(draft.id, OUTSIDE))).resolves.toMatchObject({ status: MeasurementStatus.SUBMITTED });
    expect(submitted.status).toBe(MeasurementStatus.SUBMITTED);
  });

  it('lets the engineer refuse a submitted statement: back to the company as a draft, named, with the reason', async () => {
    const s = await aSite();
    const engineer = { id: randomUUID(), label: 'Nadia Gharbi' };
    const drawn = await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-15', s.writer));
    const submitted = await s.as(() => statements.submit(s.organizationId, drawn.id, drawn.version));

    const refused = await s.as(() =>
      statements.takeBack(s.organizationId, drawn.id, submitted.version, { reason: 'couche de base à remesurer', returner: engineer, byEngineer: true }),
    );
    expect(refused).toMatchObject({
      status: MeasurementStatus.DRAFT,
      returnReason: 'couche de base à remesurer',
      returnedByLabel: 'Nadia Gharbi',
      returnedByEngineer: true,
    });
    // Out of the engineer's sight again, until the company submits it anew.
    expect(await s.as(() => statements.find(drawn.id, OUTSIDE))).toBeNull();

    // Named together or not at all; an engineer's return always named.
    await expect(h.base.measurementStatement.update({ where: { id: drawn.id }, data: { returnerId: null } })).rejects.toThrow(
      /ck_measurement_statements_returned_by/,
    );
    await expect(
      h.base.measurementStatement.update({ where: { id: drawn.id }, data: { returnerId: null, returnerLabel: null } }),
    ).rejects.toThrow(/ck_measurement_statements_returned_by/);
  });

  it('keeps on the schedule an item a statement keeps — signed, or adjusted in a draft — and lets go of one no statement holds', async () => {
    const s = await aSite();
    // Items on no task: only a statement can hold them.
    const item = (number: string, position: number) =>
      h.base.contractItem.create({
        data: { organizationId: s.organizationId, worksiteId: s.worksite.id, number, label: `Article ${number}`, unit: 'u', unitPrice: 1n, contractQuantity: 10, position },
      });
    const [signedOne, draftedOne, loose] = [await item('4.1', 4), await item('4.2', 5), await item('9.9', 9)];

    const first = await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-15', s.writer));
    const adjusted = await s.as(() =>
      statements.adjustLine(s.organizationId, first.id, signedOne.id, { version: first.version, quantity: 2, note: 'constaté sur place' }),
    );
    const submitted = await s.as(() => statements.submit(s.organizationId, first.id, adjusted.version));
    await s.as(() => statements.signOffline(s.organizationId, first.id, submitted.version, s.writer, { signerName: 'Sami Trabelsi', reason: 'papier' }));
    const second = await s.as(() => statements.create(s.organizationId, s.worksite.id, '2026-11-30', s.writer));
    await s.as(() =>
      statements.adjustLine(s.organizationId, second.id, draftedOne.id, { version: second.version, quantity: 3, note: 'constaté sur place' }),
    );

    await expect(s.as(() => contract.deleteItem(signedOne.id))).resolves.toBe('inStatement');
    await expect(s.as(() => contract.deleteItem(draftedOne.id))).resolves.toBe('inStatement');
    await expect(s.as(() => contract.deleteItem(loose.id))).resolves.toBe('deleted');
    const left = await h.base.contractItem.findMany({ where: { id: { in: [signedOne.id, draftedOne.id, loose.id] } }, orderBy: { position: 'asc' } });
    expect(left.map((one) => one.deletedAt === null)).toEqual([true, true, false]);
  });
});
