import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { ACTIVITY_KINDS, ACTIVITY_SUBJECT, DEMO_ORGANIZATION_ID, UserRole } from '@chantia/shared';
import { ActivityLog, type ActivityEventInput } from '../../src/app/shared/activity/activity-log';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { harness } from './harness';

/**
 * `activity_events` itself (docs/26 §3): written only as the contract lists,
 * never changed nor deleted — but by an account's erasure, which leaves the
 * event without anyone, and by the demonstration's purge — and its kinds
 * those shared lists.
 */
describe('the activity events, as kept', () => {
  const h = harness();

  afterAll(async () => {
    await h.base.$disconnect();
  });

  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const x = await h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress' } });
    const event = (over: Partial<ActivityEventInput> & Pick<ActivityEventInput, 'kind' | 'params'>) =>
      h.base.$transaction((tx) =>
        ActivityLog.record(tx as never, organizationId, { worksiteId: x.id, occurredAt: new Date(), actorId: accounts[1]!.id, task: null, subject: null, ...over } as ActivityEventInput),
      );
    return { organizationId, x, actor: accounts[1]!, event };
  }
  const DONE = { kind: 'task.done', params: {} } as const;

  it('keeps an event as told: never changed, never deleted — an account erased leaves it, without anyone', async () => {
    const c = await aCompany();
    await c.event(DONE);
    const row = await h.base.activityEvent.findFirstOrThrow({ where: { worksiteId: c.x.id } });
    await expect(h.base.$executeRaw`UPDATE "public"."activity_events" SET "kind" = 'task.reopened' WHERE "id" = ${row.id}::uuid`).rejects.toThrow(/never changed/);
    await expect(h.base.$executeRaw`UPDATE "public"."activity_events" SET "actor_id" = NULL, "task_label" = 'x' WHERE "id" = ${row.id}::uuid`).rejects.toThrow(/never changed/);
    await expect(h.base.$executeRaw`DELETE FROM "public"."activity_events" WHERE "id" = ${row.id}::uuid`).rejects.toThrow(/never deleted/);

    await h.base.userAccess.deleteMany({ where: { userId: c.actor.id } });
    await h.base.user.delete({ where: { id: c.actor.id } });
    expect(await h.base.activityEvent.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({ actorId: null, kind: 'task.done' });
  });

  it('writes nothing off the contract: a key not listed, a word of money, a name where the kind has none', async () => {
    const c = await aCompany();
    await expect(c.event({ kind: 'task.reopened', params: { reason: 'mal posé' } as never })).rejects.toThrow(/reason/);
    await expect(c.event({ kind: 'journal.noted', params: { date: '2026-12-01', amount: 5 } as never })).rejects.toThrow(/amount/);
    await expect(c.event({ ...DONE, subject: { id: randomUUID(), label: 'Hedi' } })).rejects.toThrow(/subject.label/);
    expect(await h.base.activityEvent.count({ where: { worksiteId: c.x.id } })).toBe(0);
  });

  it('holds in the database the kinds shared lists, no more', async () => {
    const [{ definition }] = await h.base.$queryRaw<{ definition: string }[]>`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'ck_activity_events_kind'`;
    const held = [...definition.matchAll(/'([a-z._]+)'::text/g)].map((match) => match[1]).sort();
    expect(held).toEqual([...ACTIVITY_KINDS].sort());
  });

  it('never keeps a worker\'s name: a worker erased leaves no name in the feed', async () => {
    const c = await aCompany();
    const worker = await h.base.worker.create({ data: { organizationId: c.organizationId, name: 'Hedi Trabelsi' } });
    const corrected = { kind: 'timesheet.corrected', params: { date: '2026-12-05' } } as const;
    await expect(c.event({ ...corrected, subject: { id: worker.id, label: worker.name } })).rejects.toThrow(/subject.label/);
    await c.event({ ...corrected, subject: { id: worker.id, label: null } });
    const row = await h.base.activityEvent.findFirstOrThrow({ where: { worksiteId: c.x.id } });
    // Written around the one door, the base refuses it too.
    await expect(
      h.base.$executeRaw`INSERT INTO "public"."activity_events" ("organization_id", "worksite_id", "kind", "occurred_at", "subject_id", "subject_label", "params")
        VALUES (${c.organizationId}::uuid, ${c.x.id}::uuid, 'timesheet.corrected', now(), ${worker.id}::uuid, 'Hedi Trabelsi', '{"date":"2026-12-05"}')`,
    ).rejects.toThrow(/ck_activity_events_worker_unnamed/);

    await h.base.worker.delete({ where: { id: worker.id } });
    const [{ text }] = await h.base.$queryRaw<{ text: string }[]>`SELECT row_to_json(e)::text AS text FROM "public"."activity_events" e WHERE e."id" = ${row.id}::uuid`;
    expect(text).not.toMatch(/Hedi|Trabelsi/);
  });

  it('holds unnamed in the database the kinds whose subject shared says is a worker', async () => {
    const [{ definition }] = await h.base.$queryRaw<{ definition: string }[]>`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'ck_activity_events_worker_unnamed'`;
    const held = [...definition.matchAll(/'([a-z.]+)'::text/g)].map((match) => match[1]).sort();
    expect(held).toEqual(ACTIVITY_KINDS.filter((kind) => ACTIVITY_SUBJECT[kind] === 'worker').sort());
  });

  it('refuses an event of one company on a worksite of another', async () => {
    const [a, b] = [await aCompany(), await aCompany()];
    await expect(
      h.base.$transaction((tx) => ActivityLog.record(tx as never, a.organizationId, { worksiteId: b.x.id, occurredAt: new Date(), actorId: null, task: null, subject: null, ...DONE })),
    ).rejects.toThrow(/fk_activity_events_worksites|Foreign key/i);
    expect(await h.base.activityEvent.count({ where: { worksiteId: b.x.id } })).toBe(0);
  });

  it('starts the feed on the day in Tunis, not the server\'s', async () => {
    const [{ fallback }] = await h.base.$queryRaw<{ fallback: string }[]>`SELECT pg_get_expr(d.adbin, d.adrelid) AS fallback FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum WHERE d.adrelid = '"public"."activity_tracking"'::regclass AND a.attname = 'started_on'`;
    expect(fallback).toContain('Africa/Tunis');
  });

  it('lets the demo be reset with events in it', async () => {
    await h.base.organization.upsert({ where: { id: DEMO_ORGANIZATION_ID }, update: {}, create: { id: DEMO_ORGANIZATION_ID, name: 'Démo' } });
    const worksite = await h.base.worksite.create({ data: { organizationId: DEMO_ORGANIZATION_ID, code: `D-${randomUUID().slice(0, 6)}`, name: 'Démo', status: 'in_progress' } });
    await h.base.$transaction((tx) => ActivityLog.record(tx as never, DEMO_ORGANIZATION_ID, { worksiteId: worksite.id, occurredAt: new Date(), actorId: null, task: null, subject: null, ...DONE }));
    await reset(h.base);
    expect(await h.base.activityEvent.count({ where: { organizationId: DEMO_ORGANIZATION_ID } })).toBe(0);
  });
});
