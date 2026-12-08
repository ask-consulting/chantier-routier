import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { harness } from './harness';

/**
 * The migration of the box « done » (docs/27): its taking over of the plans
 * already entered, and what the database itself keeps of the history.
 */
describe('the box « done », in the database', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  const migration = readFileSync(join(__dirname, '../../prisma/migrations/20261227090000_task_completions/migration.sql'), 'utf8');

  async function aSite() {
    const organizationId = randomUUID();
    await h.base.organization.create({ data: { id: organizationId, name: `Test ${organizationId.slice(0, 8)}` } });
    const site = await h.base.worksite.create({
      data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') },
    });
    let order = 0;
    const line = (label: string, over: { progress?: number; isControl?: boolean; parentId?: string } = {}) =>
      h.base.worksiteTask.create({ data: { organizationId, worksiteId: site.id, level: 'task', label, sortOrder: ++order, ...over } });
    return { organizationId, worksiteId: site.id, line };
  }

  it('takes over the plans entered: done at 100 %, to requalify between, and nothing else — for that company only', async () => {
    const s = await aSite();
    const done = await s.line('Signalisation', { progress: 100 });
    const halfway = await s.line('Nettoyage', { progress: 40 });
    const untouched = await s.line('Réception', { progress: 0 });
    const control = await s.line('Contrôle compactage', { progress: 100, isControl: true });
    const parent = await s.line('Lot 1', { progress: 100 });
    // Its line below is a lowest line: taken over as the others.
    const child = await s.line('Sous-tâche', { progress: 100, parentId: parent.id });
    const measured = await s.line('Enrobé', { progress: 100 });
    const item = await h.base.contractItem.create({
      data: { organizationId: s.organizationId, worksiteId: s.worksiteId, number: '1', label: 'BB', unit: 't', unitPrice: 1000n, contractQuantity: 10, position: 1 },
    });
    await h.base.taskContractItem.create({ data: { organizationId: s.organizationId, taskId: measured.id, contractItemId: item.id, plannedQuantity: 10 } });
    const elsewhere = await (await aSite()).line('Ailleurs', { progress: 100 });

    // The two statements of the taking over, on this company alone: the suite shares its database.
    const start = migration.indexOf('INSERT INTO "public"."task_completions"');
    const statements = migration.slice(start, migration.indexOf('-- The site manager', start));
    expect(statements.split('WHERE t."progress"')).toHaveLength(3);
    for (const statement of statements.split(';').filter((text) => text.trim())) {
      await h.base.$executeRawUnsafe(statement.replace('WHERE t."progress"', `WHERE t."organization_id" = '${s.organizationId}' AND t."progress"`));
    }

    const events = await h.base.taskCompletion.findMany({ where: { organizationId: s.organizationId }, orderBy: { seq: 'asc' } });
    const completedAt = async (id: string) => (await h.base.worksiteTask.findUniqueOrThrow({ where: { id } })).completedAt;
    expect(events.sort((a, b) => a.taskId.localeCompare(b.taskId))).toEqual(
      [done, child]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((task) => expect.objectContaining({ taskId: task.id, kind: 'done', byId: null, byLabel: null, reason: null, clientId: null })),
    );
    for (const event of events) {
      expect(event.at).toEqual(await completedAt(event.taskId));
    }
    const requalify = await h.base.worksiteTask.findMany({ where: { organizationId: s.organizationId, requalify: true }, select: { id: true } });
    expect(requalify).toEqual([{ id: halfway.id }]);
    expect(await h.base.taskCompletion.count({ where: { taskId: { in: [untouched.id, control.id, parent.id, measured.id, elsewhere.id] } } })).toBe(0);
  });

  it('keeps every event as written, and lets it go only with its task', async () => {
    const s = await aSite();
    const task = await s.line('Signalisation');
    const event = await h.base.taskCompletion.create({
      data: { id: randomUUID(), organizationId: s.organizationId, worksiteId: s.worksiteId, taskId: task.id, kind: 'reopened', byId: randomUUID(), byLabel: 'Ali B.', reason: 'Panneau tombé' },
    });

    await expect(h.base.taskCompletion.update({ where: { id: event.id }, data: { reason: 'Autre' } })).rejects.toThrow(/never changed/);
    await expect(h.base.taskCompletion.delete({ where: { id: event.id } })).rejects.toThrow(/only with their task/);
    await h.base.worksiteTask.delete({ where: { id: task.id } });
    expect(await h.base.taskCompletion.count({ where: { id: event.id } })).toBe(0);
  });

  it('refuses a reopening without its reason, by no one, or with a reason not trimmed or too long', async () => {
    const s = await aSite();
    const task = await s.line('Signalisation');
    const reopened = (over: Record<string, unknown>) =>
      h.base.taskCompletion.create({
        data: { id: randomUUID(), organizationId: s.organizationId, worksiteId: s.worksiteId, taskId: task.id, kind: 'reopened', byId: randomUUID(), byLabel: 'Ali B.', reason: 'Oubli', ...over },
      });
    for (const over of [{ reason: null }, { reason: '' }, { reason: ' Oubli' }, { reason: 'x'.repeat(501) }, { byId: null, byLabel: null }]) {
      await expect(reopened(over)).rejects.toThrow(/ck_task_completions_/);
    }
    await expect(reopened({ reason: 'x'.repeat(500) })).resolves.toBeTruthy();
    // A key is a done's, from the phone's queue.
    await expect(reopened({ clientId: randomUUID(), requestDigest: 'd' })).rejects.toThrow(/ck_task_completions_client/);
  });

  it('gives the site manager’s base profile the right to reopen — once, whatever it already holds', async () => {
    const update = migration.slice(migration.lastIndexOf('UPDATE "public"."access_profiles"'));
    const organizationId = randomUUID();
    await h.base.organization.create({ data: { id: organizationId, name: `Test ${organizationId.slice(0, 8)}` } });
    const manager = await h.base.accessProfile.create({ data: { organizationId, name: 'Conducteur', permissions: ['progress:record'], baseKey: 'site_manager' } });
    const foreman = await h.base.accessProfile.create({ data: { organizationId, name: 'Chef', permissions: ['progress:record'], baseKey: 'foreman' } });
    const custom = await h.base.accessProfile.create({ data: { organizationId, name: 'Perso', permissions: ['progress:record'] } });

    await h.base.$executeRawUnsafe(update);
    await h.base.$executeRawUnsafe(update);

    const held = async (id: string) => (await h.base.accessProfile.findUniqueOrThrow({ where: { id } })).permissions;
    expect(await held(manager.id)).toEqual(['progress:record', 'progress:reopen']);
    expect(await held(foreman.id)).toEqual(['progress:record']);
    expect(await held(custom.id)).toEqual(['progress:record']);
  });
});
