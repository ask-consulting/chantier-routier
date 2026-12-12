import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { DEMO_ORGANIZATION_ID, HSE_LIMITS, SAFETY_TALK_TOPICS, UserRole } from '@chantia/shared';
import { reset } from '../../src/scripts/seed/demo-seeder';
import { harness } from './harness';

/**
 * The safety talks in the database (docs/36 §3, §7): frozen as made, who
 * attended written with the talk alone, a photo on one thing only — and the
 * three doors: the demonstration's purge, an account erased, the end of
 * keeping of one talk.
 */
describe('a safety talk, in the database', () => {
  const h = harness();

  afterAll(async () => {
    await h.base.$disconnect();
  });

  async function aSite(organizationId: string) {
    return h.base.worksite.create({ data: { organizationId, code: `RN-${randomUUID().slice(0, 6)}`, name: 'RN7', status: 'in_progress', plannedStartDate: new Date('2026-11-01T00:00:00Z') } });
  }
  async function aCompany() {
    const { organizationId, accounts } = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.WORKER }]);
    const site = await aSite(organizationId);
    const worker = (name = 'Sami') => h.base.worker.create({ data: { organizationId, name } });
    const file = (kind = 'hse_photo') =>
      h.base.storedFile.create({ data: { organizationId, worksiteId: site.id, kind, storageKey: `k/${randomUUID()}`, contentType: 'image/jpeg', size: 1, originalName: 'f.jpg', uploadedById: accounts[1]!.id } });
    const data = (over: object = {}) => ({ organizationId, worksiteId: site.id, requestId: randomUUID(), heldOn: new Date('2026-12-11T00:00:00Z'), topicCode: 'heat', ledById: accounts[1]!.id, ...over });
    const talk = (over: object = {}) => h.base.safetyTalk.create({ data: data(over) });
    const event = (over: object = {}) => ({ organizationId, worksiteId: site.id, requestId: randomUUID(), kind: 'near_miss', occurredAt: new Date(), description: 'x', ...over });
    return { organizationId, site, leader: accounts[1]!, worker, file, data, talk, event };
  }
  const full = async (c: Awaited<ReturnType<typeof aCompany>>) => {
    const [worker, sheet] = [await c.worker(), await c.file()];
    const talk = await c.talk({ topicCode: null, topicText: 'Le vent', notes: 'Rappel', photoFileId: sheet.id, participants: { create: [{ workerId: worker.id }] } });
    return { talk, worker, sheet };
  };
  const participants = (talkId: string) => h.base.safetyTalkParticipant.count({ where: { talkId } });

  it('takes every topic of shared and no other, one exactly, within the contract’s lengths', async () => {
    const c = await aCompany();
    for (const topicCode of SAFETY_TALK_TOPICS) {
      await c.talk({ topicCode });
    }
    await expect(c.talk({ topicCode: 'football' })).rejects.toThrow(/ck_safety_talks_topic_code/);
    await expect(c.talk({ topicCode: null })).rejects.toThrow(/exactly one topic/);
    await expect(c.talk({ topicText: 'Le vent' })).rejects.toThrow(/exactly one topic/);
    const text = (length: number) => 'é'.repeat(length);
    await c.talk({ topicCode: null, topicText: text(HSE_LIMITS.talkTopicTextMax), notes: text(HSE_LIMITS.talkNotesMax) });
    await expect(c.talk({ topicCode: null, topicText: text(HSE_LIMITS.talkTopicTextMax + 1) })).rejects.toThrow(/ck_safety_talks_topic_text/);
    await expect(c.talk({ topicCode: null, topicText: '' })).rejects.toThrow(/ck_safety_talks_topic_text/);
    await expect(c.talk({ notes: text(HSE_LIMITS.talkNotesMax + 1) })).rejects.toThrow(/ck_safety_talks_notes/);
  });

  it('is never changed nor deleted, and who attended is written with it alone', async () => {
    const c = await aCompany();
    const { talk, worker } = await full(c);
    const where = { id: talk.id };
    await expect(h.base.safetyTalk.update({ where, data: { notes: 'Autre' } })).rejects.toThrow(/never changed/);
    await expect(h.base.safetyTalk.delete({ where })).rejects.toThrow(/never deleted/);
    const late = await c.worker('Nour');
    const row = { talkId: talk.id, organizationId: c.organizationId, worksiteId: c.site.id };
    await expect(h.base.safetyTalkParticipant.create({ data: { ...row, workerId: late.id } })).rejects.toThrow(/written with it/);
    await expect(h.base.safetyTalkParticipant.updateMany({ where: { talkId: talk.id }, data: { workerId: late.id } })).rejects.toThrow(/never changed/);
    await expect(h.base.safetyTalkParticipant.deleteMany({ where: { talkId: talk.id } })).rejects.toThrow(/never taken away/);
    // In the transaction of another talk: no more.
    await expect(h.base.$transaction(async (tx) => {
      await tx.safetyTalk.create({ data: c.data() });
      await tx.safetyTalkParticipant.create({ data: { ...row, workerId: late.id } });
    })).rejects.toThrow(/written with it/);
    // Who attended and the sheet stay as long as the talk; neither of another company.
    await expect(h.base.worker.delete({ where: { id: worker.id } })).rejects.toThrow(/fk_safety_talk_participants_workers|Foreign key/);
    await expect(h.base.storedFile.delete({ where: { id: talk.photoFileId! } })).rejects.toThrow(/fk_safety_talks_files|Foreign key/);
    const b = await aCompany();
    const theirs = await b.worker('Karim');
    await expect(c.talk({ participants: { create: [{ workerId: theirs.id }] } })).rejects.toThrow(/fk_safety_talk_participants_workers|Foreign key/);
    const theirFile = await b.file();
    await expect(c.talk({ photoFileId: theirFile.id })).rejects.toThrow(/fk_safety_talks_files|Foreign key/);
    expect(await participants(talk.id)).toBe(1);
  });

  it('keeps no one’s name: the account that led it erased, its id alone goes', async () => {
    const c = await aCompany();
    const talk = await c.talk({ notes: 'Rappel' });
    const sql = (set: string) => h.base.$executeRawUnsafe(`UPDATE "public"."safety_talks" SET ${set} WHERE "id" = '${talk.id}'::uuid`);
    await expect(sql(`"led_by_id" = NULL, "notes" = 'Autre'`)).rejects.toThrow(/never changed/);
    // Given to somebody else: never — only taken away.
    await expect(sql(`"led_by_id" = gen_random_uuid()`)).rejects.toThrow(/never changed/);
    await h.base.user.delete({ where: { id: c.leader.id } });
    expect(await h.base.safetyTalk.findUniqueOrThrow({ where: { id: talk.id } })).toMatchObject({ ledById: null, notes: 'Rappel', topicCode: 'heat' });
    await expect(sql(`"led_by_id" = gen_random_uuid()`)).rejects.toThrow(/never changed/);
  });

  it('empties at the end of its keeping what it says, who attended and its sheet — all of it, and of no other talk', async () => {
    const c = await aCompany();
    const { talk, sheet } = await full(c);
    const sibling = await full(c);
    const EMPTIED = `"topic_text" = NULL, "notes" = NULL, "photo_file_id" = NULL`;
    const through = (door: string, talkId: string, set: string | null) =>
      h.base.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('chantia.anonymise_safety_talk', ${door}, true)`;
        await (set === null ? tx.safetyTalkParticipant.deleteMany({ where: { talkId } }) : tx.$executeRawUnsafe(`UPDATE "public"."safety_talks" SET ${set} WHERE "id" = '${talkId}'::uuid`));
      });
    for (const door of [randomUUID(), '', 'n’importe quoi']) {
      await expect(through(door, talk.id, EMPTIED)).rejects.toThrow(/never changed/);
      await expect(through(door, talk.id, null)).rejects.toThrow(/never taken away/);
    }
    for (const partly of [`"topic_text" = NULL, "notes" = NULL`, `"topic_text" = NULL, "photo_file_id" = NULL`, `"notes" = NULL, "photo_file_id" = NULL`, `${EMPTIED}, "held_on" = '2020-01-01'`]) {
      await expect(through(talk.id, talk.id, partly)).rejects.toThrow(/never changed/);
    }
    // This talk's door opens no other.
    await expect(through(talk.id, sibling.talk.id, EMPTIED)).rejects.toThrow(/never changed/);
    await expect(through(talk.id, sibling.talk.id, null)).rejects.toThrow(/never taken away/);

    await through(talk.id, talk.id, null);
    await through(talk.id, talk.id, EMPTIED);
    await h.base.storedFile.delete({ where: { id: sheet.id } });
    expect(await h.base.safetyTalk.findUniqueOrThrow({ where: { id: talk.id } })).toMatchObject({ topicText: null, topicCode: null, notes: null, photoFileId: null, ledById: c.leader.id });
    expect(await participants(talk.id)).toBe(0);
    expect(await h.base.safetyTalk.findUniqueOrThrow({ where: { id: sibling.talk.id } })).toMatchObject({ topicText: 'Le vent', notes: 'Rappel', photoFileId: sibling.sheet.id });
    expect(await participants(sibling.talk.id)).toBe(1);
  });

  it('holds a photo of its kind, on one thing only: a talk, or a report', async () => {
    const c = await aCompany();
    await expect(c.talk({ photoFileId: (await c.file('plan')).id })).rejects.toThrow(/of kind hse_photo/);
    const onTalk = await c.file();
    await c.talk({ photoFileId: onTalk.id });
    await expect(c.talk({ photoFileId: onTalk.id })).rejects.toThrow(/photo_file_id|Unique constraint/);
    await expect(h.base.hseEvent.create({ data: c.event({ photos: { create: [{ fileId: onTalk.id, position: 0 }] } }) })).rejects.toThrow(/on a safety talk already/);
    const onReport = await c.file();
    await h.base.hseEvent.create({ data: c.event({ photos: { create: [{ fileId: onReport.id, position: 0 }] } }) });
    await expect(c.talk({ photoFileId: onReport.id })).rejects.toThrow(/on a hse_event already/);
  });

  it('makes the second wait for the first on the same photo, then refuses it — whichever comes first', async () => {
    const c = await aCompany();
    /** The first writing held open while the second starts: without the file's lock, the second would not see it. */
    const second = async (first: (tx: Prisma.TransactionClient) => Promise<unknown>, then: () => Promise<unknown>) => {
      let written!: () => void;
      const open = new Promise<void>((resolve) => (written = resolve));
      const holding = h.base.$transaction(async (tx) => {
        await first(tx);
        written();
        await new Promise((resolve) => setTimeout(resolve, 400));
      });
      await open;
      const [, outcome] = await Promise.all([holding, then().then(() => 'taken twice', (error: unknown) => String(error))]);
      return outcome;
    };
    const onReport = (fileId: string) => ({ data: c.event({ photos: { create: [{ fileId, position: 0 }] } }) });
    const onTalk = (photoFileId: string) => ({ data: c.data({ photoFileId }) });
    const one = await c.file();
    expect(await second((tx) => tx.hseEvent.create(onReport(one.id)), () => h.base.safetyTalk.create(onTalk(one.id)))).toMatch(/on a hse_event already/);
    const two = await c.file();
    expect(await second((tx) => tx.safetyTalk.create(onTalk(two.id)), () => h.base.hseEvent.create(onReport(two.id)))).toMatch(/on a safety talk already/);
  });

  it('goes with the demo when it is reset — and with no other company’s', async () => {
    await h.base.organization.upsert({ where: { id: DEMO_ORGANIZATION_ID }, create: { id: DEMO_ORGANIZATION_ID, name: 'Démo' }, update: {} });
    const organizationId = DEMO_ORGANIZATION_ID;
    const site = await aSite(organizationId);
    const worker = await h.base.worker.create({ data: { organizationId, name: 'Démo' } });
    const sheet = await h.base.storedFile.create({ data: { organizationId, worksiteId: site.id, kind: 'hse_photo', storageKey: `k/${randomUUID()}`, contentType: 'image/jpeg', size: 1, originalName: 'f.jpg', uploadedById: randomUUID() } });
    await h.base.safetyTalk.create({ data: { organizationId, worksiteId: site.id, requestId: randomUUID(), heldOn: new Date(), topicCode: 'ppe', photoFileId: sheet.id, participants: { create: [{ workerId: worker.id }] } } });
    const c = await aCompany();
    const kept = await full(c);

    await reset(h.base);

    expect(await h.base.safetyTalk.count({ where: { organizationId } })).toBe(0);
    expect(await h.base.safetyTalkParticipant.count({ where: { organizationId } })).toBe(0);
    expect(await h.base.storedFile.count({ where: { id: sheet.id } })).toBe(0);
    // The purge's door names the demonstration alone: another company asked for, nothing opens.
    await expect(h.base.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('chantia.purge_org', ${c.organizationId}, true)`;
      await tx.safetyTalk.deleteMany({ where: { organizationId: c.organizationId } });
    })).rejects.toThrow(/never deleted/);
    expect(await participants(kept.talk.id)).toBe(1);
  });
});
