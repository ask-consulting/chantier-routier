import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { HSE_ERRORS, HSE_LIMITS, Permission, type IAccessGrant, type ICreateSafetyTalk } from '@chantia/shared';
import type { AccountNames } from '@shared/accounts/account-names.port';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import type { HseCaller } from './application/hse.handlers';
import { GetSafetyTalkSheetHandler, GetSafetyTalkSheetQuery, GetSafetyTalksHandler, GetSafetyTalksQuery, HoldSafetyTalkCommand, HoldSafetyTalkHandler } from './application/safety-talk.handlers';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import type { FileStore } from '../files/domain/file.ports';
import { HseRequestIdTakenException, SafetyTalkRefusedException } from './domain/hse.exceptions';
import { decodeTalkCursor, encodeTalkCursor } from './domain/safety-talk-cursor';
import type { NewSafetyTalk, SafetyTalkPort, SafetyTalkRow } from './domain/safety-talk.port';
import { SafetyTalkRepository } from './infrastructure/safety-talk.repository';

const SITE = 'site-1';
// 00:30 in Tunis on the 12th: still the 11th in UTC.
const NOW = new Date('2026-12-11T23:30:00Z');
const caller = (id: string, ...permissions: Permission[]): HseCaller => ({ id, external: false, grant: { accesses: [{ permissions, allWorksites: false, worksiteIds: [SITE] }] as never } as IAccessGrant });
const FOREMAN = caller('foreman', Permission.HSE_REPORT);
const ID = '00000000-0000-4000-8000-000000000001';

const row = (over: Partial<SafetyTalkRow> = {}): SafetyTalkRow => ({
  id: ID, worksiteId: SITE, heldOn: '2026-12-12', topicCode: 'heat', topicText: null, notes: null, ledById: 'foreman', photoFileId: null, createdAt: NOW, participants: [{ workerId: 'w-1', name: 'Sami' }], ...over,
});
const port = (over: Partial<SafetyTalkPort> = {}): SafetyTalkPort => ({
  byRequestId: vi.fn(async () => null),
  page: vi.fn(async () => [row()]),
  sheetOf: vi.fn(async () => null),
  create: vi.fn(async (talk: NewSafetyTalk) => row({ topicCode: talk.topicCode, topicText: talk.topicText, notes: talk.notes })),
  ...over,
});
const names: AccountNames = { names: vi.fn(async (ids: readonly string[]) => ids.map((id) => ({ id, firstName: id, lastName: '' }))) };
const talk = (over: Partial<ICreateSafetyTalk> = {}): ICreateSafetyTalk => ({ requestId: 'r-1', date: '2026-12-12', topic: { code: 'heat' }, participants: ['w-1'], ...over });
const hold = (talks: SafetyTalkPort, data: ICreateSafetyTalk, who = FOREMAN) => new HoldSafetyTalkHandler(talks, names).execute(new HoldSafetyTalkCommand('org', who, SITE, data, NOW));
const refusal = async (sent: Promise<unknown>) => ((await sent.catch((error: unknown) => error)) as SafetyTalkRefusedException).fieldErrors;

describe('keeping a safety talk', () => {
  it('writes it on the site’s day, a blank note as none, and counts who attended for its author', async () => {
    const talks = port();
    expect(await hold(talks, talk({ notes: '  ' }))).toEqual({
      id: ID, worksiteId: SITE, date: '2026-12-12', topic: { code: 'heat' }, participants: null, participantCount: 1, notes: null, ledByLabel: 'foreman', createdAt: NOW.toISOString(), replayed: false,
    });
    expect(talks.create).toHaveBeenCalledWith({ organizationId: 'org', worksiteId: SITE, requestId: 'r-1', heldOn: '2026-12-12', topicCode: 'heat', topicText: null, notes: null, ledById: 'foreman', participants: ['w-1'], photoFileId: null });
    expect(await hold(talks, talk({ topic: { text: 'Le vent' }, notes: 'Rappel', photoId: 'f-1' }))).toMatchObject({ topic: { text: 'Le vent' }, notes: 'Rappel' });
    expect(talks.create).toHaveBeenLastCalledWith(expect.objectContaining({ topicCode: null, topicText: 'Le vent', photoFileId: 'f-1' }));
  });

  it('refuses a day out of range, no topic or two, a participant twice — every field at once', async () => {
    const talks = port();
    const range = { field: 'date', code: HSE_ERRORS.talkDateOutOfRange, params: { max: HSE_LIMITS.talkDaysMax } };
    expect(await refusal(hold(talks, talk({ date: '2026-12-13', topic: {} as never, participants: ['w-1', 'w-1'] })))).toMatchObject([range, { field: 'topic', code: HSE_ERRORS.invalid }, { field: 'participants', code: HSE_ERRORS.invalid }]);
    expect(await refusal(hold(talks, talk({ date: '2026-12-04' })))).toMatchObject([range]);
    expect(await refusal(hold(talks, talk({ topic: { code: 'heat', text: 'x' } as never })))).toMatchObject([{ field: 'topic' }]);
    expect(talks.create).not.toHaveBeenCalled();
    await hold(talks, talk({ date: '2026-12-05' }));
    expect(talks.create).toHaveBeenCalledTimes(1);
  });

  it('gives the talk kept back before any rule, and 409 for another author, worksite or an erased one', async () => {
    const kept = port({ byRequestId: vi.fn(async () => row()) });
    expect(await hold(kept, talk())).toMatchObject({ id: ID, replayed: true });
    const old = port({ byRequestId: vi.fn(async () => row({ heldOn: '2020-01-01' })) });
    expect(await hold(old, talk({ date: '2020-01-01' }))).toMatchObject({ replayed: true });
    for (const other of [{ ledById: 'other' }, { ledById: null }, { worksiteId: 'site-2' }]) {
      await expect(hold(port({ byRequestId: vi.fn(async () => row(other)) }), talk())).rejects.toBeInstanceOf(HseRequestIdTakenException);
    }
    expect(kept.create).not.toHaveBeenCalled();
  });

  it('never gives back the talk kept when what is sent under its key is another — who attended in any order is the same', async () => {
    const kept = port({ byRequestId: vi.fn(async () => row({ participants: [{ workerId: 'w-2', name: 'Ali' }, { workerId: 'w-1', name: 'Sami' }] })) });
    const two = ['w-1', 'w-2'];
    expect(await hold(kept, talk({ participants: two, notes: ' ' }))).toMatchObject({ replayed: true });
    for (const over of [{ date: '2026-12-11' }, { topic: { code: 'ppe' } }, { topic: { text: 'heat' } }, { notes: 'x' }, { photoId: 'f-1' }, { participants: ['w-1'] }, { participants: [] }] as Partial<ICreateSafetyTalk>[]) {
      await expect(hold(kept, talk({ participants: two, ...over })), JSON.stringify(over)).rejects.toBeInstanceOf(HseRequestIdTakenException);
    }
    expect(kept.create).not.toHaveBeenCalled();
  });

  it('gives back the one another request just wrote with the same sheet, and refuses the sheet when it was not this one', async () => {
    const sheet = () => vi.fn(async () => { throw new SafetyTalkRefusedException([{ field: 'photoId', code: HSE_ERRORS.invalid }]); });
    const raced = port({ create: sheet(), byRequestId: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(row({ photoFileId: 'f-1' })) });
    expect(await hold(raced, talk({ photoId: 'f-1' }))).toMatchObject({ replayed: true });
    expect(await refusal(hold(port({ create: sheet() }), talk({ photoId: 'f-1' })))).toMatchObject([{ field: 'photoId' }]);
  });

  it('gives back the one another request just wrote, and any other failure as it is', async () => {
    const taken = vi.fn(async () => { throw new HseRequestIdTakenException(); });
    expect(await hold(port({ create: taken, byRequestId: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(row()) }), talk())).toMatchObject({ replayed: true });
    await expect(hold(port({ create: taken }), talk())).rejects.toBeInstanceOf(HseRequestIdTakenException);
    const down = port({ create: vi.fn(async () => { throw new Error('down'); }) });
    await expect(hold(down, talk())).rejects.toThrow('down');
    expect(down.byRequestId).toHaveBeenCalledTimes(1);
  });

  it('refuses an outside party, whatever its profile, before reading anything', async () => {
    const talks = port();
    await expect(hold(talks, talk(), { ...FOREMAN, external: true })).rejects.toBeInstanceOf(ForbiddenException);
    expect(talks.byRequestId).not.toHaveBeenCalled();
  });
});

describe('reading the safety talks', () => {
  const list = (talks: SafetyTalkPort, who: HseCaller, cursor?: string, limit?: string) => new GetSafetyTalksHandler(talks, names).execute(new GetSafetyTalksQuery(who, SITE, cursor, limit));

  it('names who attended under hse:read or timesheet:read only, and reads the caller’s own without hse:read', async () => {
    const talks = port();
    expect((await list(talks, caller('safety', Permission.HSE_READ))).items[0]).toMatchObject({ participants: [{ workerId: 'w-1', name: 'Sami' }], participantCount: 1 });
    expect(talks.page).toHaveBeenLastCalledWith(SITE, { before: null, take: HSE_LIMITS.talkPageDefault + 1 });
    expect((await list(talks, FOREMAN)).items[0]).toMatchObject({ participants: null, participantCount: 1 });
    expect(talks.page).toHaveBeenLastCalledWith(SITE, { ledById: 'foreman', before: null, take: HSE_LIMITS.talkPageDefault + 1 });
    expect((await list(talks, caller('foreman', Permission.HSE_REPORT, Permission.TIMESHEET_READ))).items[0]).toMatchObject({ participants: [{ name: 'Sami' }] });
    expect(talks.page).toHaveBeenLastCalledWith(SITE, expect.objectContaining({ ledById: 'foreman' }));
    for (const refused of [caller('x', Permission.TIMESHEET_READ), { ...caller('x', Permission.HSE_READ), external: true }]) {
      await expect(list(talks, refused)).rejects.toBeInstanceOf(ForbiddenException);
    }
  });

  it('shows an anonymised talk with no topic, nobody and no leader', async () => {
    const talks = port({ page: vi.fn(async () => [row({ topicCode: null, ledById: null, participants: [] })]) });
    expect((await list(talks, caller('safety', Permission.HSE_READ))).items[0]).toMatchObject({ topic: null, participants: [], participantCount: 0, ledByLabel: null });
  });

  it('gives a cursor only when something follows, reads on from it, and refuses any other', async () => {
    const second = row({ id: ID.replace(/1$/, '2'), heldOn: '2026-12-10' });
    const talks = port({ page: vi.fn(async () => [row(), second]) });
    const page = await list(talks, FOREMAN, undefined, '1');
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBe(encodeTalkCursor(row()));
    expect((await list(talks, FOREMAN, undefined, '2')).nextCursor).toBeNull();
    await list(talks, FOREMAN, page.nextCursor!, '100');
    expect(talks.page).toHaveBeenLastCalledWith(SITE, { ledById: 'foreman', before: { heldOn: '2026-12-12', createdAt: NOW, id: ID }, take: 101 });
    for (const limit of ['0', '101', '01', '1.5', '', 'x']) {
      expect(await refusal(list(talks, FOREMAN, undefined, limit))).toMatchObject([{ field: 'limit', code: HSE_ERRORS.invalid }]);
    }
    expect(await refusal(list(talks, FOREMAN, 'nope!'))).toMatchObject([{ field: 'cursor', code: HSE_ERRORS.invalid }]);
  });
});

describe('the talks’ cursor', () => {
  const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64url');

  it('reads its own back, and nothing else', () => {
    const keys = { heldOn: '2026-12-12', createdAt: NOW, id: ID };
    const own = encodeTalkCursor(keys);
    expect(decodeTalkCursor(own)).toEqual(keys);
    for (const text of ['', `${own}=`, 'a'.repeat(121), b64(`2026-02-30|${NOW.toISOString()}|${ID}`), b64(`2026-13-01|${NOW.toISOString()}|${ID}`), b64(`2026-12-12|2026-12-11T25:00:00.000Z|${ID}`), b64(`2026-12-12|${ID}`)]) {
      expect(decodeTalkCursor(text), text).toBeNull();
    }
  });
});

describe('the talks’ repository', () => {
  const stored = { ...row(), organizationId: 'org', requestId: 'r-1', photoFileId: null, heldOn: new Date('2026-12-12T00:00:00Z'), participants: [{ workerId: 'w-2', worker: { name: 'Zied' } }, { workerId: 'w-1', worker: { name: 'Ali' } }] };
  const asked: NewSafetyTalk = { organizationId: 'org', worksiteId: SITE, requestId: 'r-1', heldOn: '2026-12-12', topicCode: null, topicText: 'Le vent', notes: null, ledById: 'foreman', participants: ['w-1', 'w-2'], photoFileId: 'f-1' };
  const client = (raw: unknown[][], create = vi.fn(async () => stored)) => {
    const told = vi.fn(async () => ({}));
    const tx = { $queryRaw: vi.fn(async () => raw.shift() ?? []), safetyTalk: { create }, activityEvent: { create: told } };
    return { told, client: { $transaction: (run: (t: typeof tx) => Promise<unknown>) => run(tx), safetyTalk: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => [stored]) } } as unknown as TenantPrismaClient };
  };
  const there = [{ worker_id: 'w-1' }, { worker_id: 'w-2' }];

  it('writes a talk with who attended, sorted by name when read, and tells the feed a free topic as « other »', async () => {
    const db = client([there, [{ id: 'f-1' }], [{ n: 0 }]]);
    expect((await new SafetyTalkRepository(db.client).create(asked)).participants.map((one) => one.name)).toEqual(['Ali', 'Zied']);
    expect(JSON.stringify(db.told.mock.calls)).toContain('"topic":"other"');
    expect(JSON.stringify(db.told.mock.calls)).not.toMatch(/vent|w-1|Ali/);
  });

  it('refuses a worker not on the worksite, a photo not the caller’s or attached already, and a key taken', async () => {
    const refused = (raw: unknown[][]) => refusal(new SafetyTalkRepository(client(raw).client).create(asked));
    expect(await refused([[there[0]]])).toMatchObject([{ field: 'participants', code: HSE_ERRORS.participantNotOnWorksite }]);
    expect(await refused([there, []])).toMatchObject([{ field: 'photoId', code: HSE_ERRORS.invalid }]);
    expect(await refused([there, [{ id: 'f-1' }], [{ n: 1 }]])).toMatchObject([{ field: 'photoId', code: HSE_ERRORS.invalid }]);
    const fails = (error: unknown) => new SafetyTalkRepository(client([there], vi.fn(async () => { throw error; })).client).create({ ...asked, photoFileId: null });
    await expect(fails(new Prisma.PrismaClientKnownRequestError('taken', { code: 'P2002', clientVersion: 'x' }))).rejects.toBeInstanceOf(HseRequestIdTakenException);
    await expect(fails(new Error('down'))).rejects.toThrow('down');
  });

  it('reads a page after three keys, newest first', async () => {
    const db = client([]);
    const repository = new SafetyTalkRepository(db.client);
    expect(await repository.byRequestId('r-9')).toBeNull();
    expect((await repository.page(SITE, { before: { heldOn: '2026-12-12', createdAt: NOW, id: ID }, take: 3 }))[0]).toMatchObject({ heldOn: '2026-12-12' });
    const day = new Date('2026-12-12T00:00:00Z');
    expect(db.client.safetyTalk.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 3, where: { worksiteId: SITE, OR: [{ heldOn: { lt: day } }, { heldOn: day, createdAt: { lt: NOW } }, { heldOn: day, createdAt: NOW, id: { lt: ID } }] } }));
  });
});

describe('the signed sheet of a talk', () => {
  const SAFETY = caller('safety', Permission.HSE_READ);
  const LINK = { url: 'https://files.test/raw', expiresAt: '2026-12-11T23:35:00.000Z' };
  const store = (link: typeof LINK | null = LINK) => ({ signedLink: vi.fn(async () => link) }) as unknown as FileStore;
  const read = (talks: SafetyTalkPort, files: FileStore, who: HseCaller = SAFETY) => new GetSafetyTalkSheetHandler(talks, files).execute(new GetSafetyTalkSheetQuery(who, SITE, ID));

  it('gives a link to the sheet of this talk, of this worksite, as a safety photo', async () => {
    const talks = port({ sheetOf: vi.fn(async () => 'f-1') });
    const files = store();
    expect(await read(talks, files)).toEqual({ id: 'f-1', ...LINK });
    expect(talks.sheetOf).toHaveBeenCalledWith(SITE, ID);
    expect(files.signedLink).toHaveBeenCalledWith('f-1', SITE, 'hse_photo');
  });

  it('refuses whoever has not hse:read, who led it included, and an outside party holding it — before reading', async () => {
    const talks = port({ sheetOf: vi.fn(async () => 'f-1') });
    for (const who of [FOREMAN, { ...SAFETY, external: true }]) {
      await expect(read(talks, store(), who)).rejects.toBeInstanceOf(ForbiddenException);
    }
    expect(talks.sheetOf).not.toHaveBeenCalled();
  });

  it('answers the same 404 for no sheet and for a file gone', async () => {
    const files = store();
    await expect(read(port(), files)).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(files.signedLink).not.toHaveBeenCalled();
    await expect(read(port({ sheetOf: vi.fn(async () => 'f-1') }), store(null))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});
