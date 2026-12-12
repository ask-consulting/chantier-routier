import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { HSE_ERRORS, HSE_LIMITS, HseEventKind, HseSeverity, Permission, type IAccessGrant, type ICorrectHseEvent, type ICreateHseEvent } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import type { AccountNames } from '@shared/accounts/account-names.port';
import type { FileStore } from '@src/app/files/domain/file.ports';
import {
  CancelHseEventCommand,
  CancelHseEventHandler,
  CorrectHseEventCommand,
  CorrectHseEventHandler,
  GetHseEventHandler,
  GetHsePhotoLinkHandler,
  GetHsePhotoLinkQuery,
  GetHseTeamHandler,
  GetHseTeamQuery,
  GetHseEventQuery,
  GetHseEventsHandler,
  GetHseEventsQuery,
  type HseCaller,
  ReportHseEventCommand,
  ReportHseEventHandler,
} from './application/hse.handlers';
import { HseEventRefusedException, HsePhotosRefusedException, HseReasonRefusedException, HseRequestIdTakenException, HseStaleException, VictimNotOnWorksiteException } from './domain/hse.exceptions';
import type { HseEventRow, HsePort, NewHseEvent } from './domain/hse.port';
import type { HseReportContent } from './domain/report-content';
import { HseRepository } from './infrastructure/hse.repository';

const SITE = 'site-1';
const NOW = new Date('2026-12-11T10:00:00Z');
const grant = (...permissions: Permission[]): IAccessGrant => ({ accesses: [{ permissions, allWorksites: false, worksiteIds: [SITE] }] as never });
const caller = (id: string, ...permissions: Permission[]): HseCaller => ({ id, external: false, grant: grant(...permissions) });
const FOREMAN = caller('foreman', Permission.HSE_REPORT);
const SAFETY = caller('safety', Permission.HSE_READ, Permission.HSE_REPORT);

function row(over: Partial<HseEventRow> = {}): HseEventRow {
  return {
    id: 'e-1',
    worksiteId: SITE,
    requestId: 'r-1',
    kind: HseEventKind.ACCIDENT,
    severity: HseSeverity.MEDICAL,
    occurredAt: new Date('2026-12-11T08:00:00Z'),
    taskId: null,
    place: null,
    description: 'Chute',
    immediateActions: null,
    reportedById: 'foreman',
    reportedAt: NOW,
    cancelledAt: null,
    cancelledById: null,
    cancelReason: null,
    updatedAt: NOW,
    version: 1,
    victims: [{ workerId: 'w-1', name: 'Sami' }],
    photoIds: [],
    corrections: [],
    actions: [],
    closing: null,
    ...over,
  };
}

/** What `accident()` says, as kept. */
const reported = (over: Partial<HseReportContent> = {}): HseReportContent => ({
  kind: HseEventKind.ACCIDENT,
  severity: HseSeverity.MEDICAL,
  occurredAt: new Date('2026-12-11T08:00:00Z'),
  taskId: null,
  place: null,
  description: 'Chute',
  immediateActions: null,
  victims: ['w-1'],
  photoIds: [],
  ...over,
});

function port(over: Partial<HsePort> = {}): HsePort {
  return {
    byRequestId: vi.fn(async () => null),
    asReported: vi.fn(async () => reported()),
    event: vi.fn(async () => row()),
    events: vi.fn(async () => [row()]),
    taskOnWorksite: vi.fn(async () => true),
    create: vi.fn(async (event: NewHseEvent) => row({ requestId: event.requestId, reportedById: event.reportedById })),
    hasPhoto: vi.fn(async () => true),
    team: vi.fn(async () => [
      { workerId: 'w-2', name: 'Sami', qualification: null },
      { workerId: 'w-1', name: 'Sami', qualification: null },
      { workerId: 'w-3', name: 'Ali', qualification: null },
    ]),
    correct: vi.fn(async () => row({ version: 2, corrections: [{ at: NOW, byId: 'safety', reason: 'Gravité revue' }] })),
    cancel: vi.fn(async () => row({ cancelledAt: NOW, cancelledById: 'safety', cancelReason: 'Doublon' })),
    ...over,
  };
}

const names: AccountNames = { names: vi.fn(async (ids: readonly string[]) => ids.map((id) => ({ id, firstName: id, lastName: '' }))) };
const accident = (over: Partial<ICreateHseEvent> = {}): ICreateHseEvent => ({
  requestId: 'r-1',
  kind: HseEventKind.ACCIDENT,
  occurredAt: '2026-12-11T08:00:00Z',
  description: 'Chute',
  victims: ['w-1'],
  severity: HseSeverity.MEDICAL,
  ...over,
});
const report = (hse: HsePort, who: HseCaller, data: ICreateHseEvent) => new ReportHseEventHandler(hse, names).execute(new ReportHseEventCommand('org', who, SITE, data, NOW));

describe('reporting a safety event', () => {
  it('writes an accident with its victims, and gives it to its author without their names', async () => {
    const hse = port();
    const created = await report(hse, FOREMAN, accident({ place: '  ', immediateActions: 'Soins' }));
    expect(hse.create).toHaveBeenCalledWith(expect.objectContaining({ severity: HseSeverity.MEDICAL, victims: ['w-1'], place: null, immediateActions: 'Soins', reportedById: 'foreman' }));
    expect(created).toMatchObject({ replayed: false, victims: null, photos: null, reportedByLabel: 'foreman', state: 'open' });
  });

  it('writes a near miss with no victim nor severity, closed with nothing waiting', async () => {
    const hse = port({ create: vi.fn(async () => row({ kind: HseEventKind.NEAR_MISS, severity: null, victims: [] })) });
    const created = await report(hse, SAFETY, accident({ kind: HseEventKind.NEAR_MISS, victims: undefined, severity: undefined }));
    expect(hse.create).toHaveBeenCalledWith(expect.objectContaining({ severity: null, victims: [] }));
    expect(created).toMatchObject({ victims: [], photos: [], state: 'closed' });
  });

  it('keeps a time a few minutes ahead as now', async () => {
    const hse = port();
    await report(hse, FOREMAN, accident({ occurredAt: '2026-12-11T10:05:00Z' }));
    expect(hse.create).toHaveBeenCalledWith(expect.objectContaining({ occurredAt: NOW }));
  });

  it('gives back the author’s report under its key before any rule, and 409 for another author or worksite', async () => {
    const kept = port({ byRequestId: vi.fn(async () => row()) });
    expect(await report(kept, FOREMAN, accident())).toMatchObject({ id: 'e-1', replayed: true });
    expect(kept.create).not.toHaveBeenCalled();
    expect(kept.asReported).not.toHaveBeenCalled();
    // Sent too long ago to be taken now: still the one kept.
    const old = new Date('2026-11-01T08:00:00Z');
    const late = port({ byRequestId: vi.fn(async () => row({ occurredAt: old, reportedAt: old })) });
    expect(await report(late, FOREMAN, accident({ occurredAt: old.toISOString() }))).toMatchObject({ replayed: true });
    await expect(report(port({ byRequestId: vi.fn(async () => row({ reportedById: 'other' })) }), FOREMAN, accident())).rejects.toBeInstanceOf(HseRequestIdTakenException);
    await expect(report(port({ byRequestId: vi.fn(async () => row({ worksiteId: 'site-2' })) }), FOREMAN, accident())).rejects.toBeInstanceOf(HseRequestIdTakenException);
    // An erased author's key: theirs no more, nobody's to resend.
    await expect(report(port({ byRequestId: vi.fn(async () => row({ reportedById: null })) }), FOREMAN, accident())).rejects.toBeInstanceOf(HseRequestIdTakenException);
  });

  it.each<[string, Partial<ICreateHseEvent>]>([
    ['the kind', { kind: HseEventKind.NEAR_MISS, victims: undefined, severity: undefined }],
    ['the severity', { severity: HseSeverity.FIRST_AID }],
    ['the time', { occurredAt: '2026-12-11T08:01:00Z' }],
    ['the task', { taskId: 't-1' }],
    ['the place', { place: 'PK 2+300' }],
    ['the text', { description: 'Chute de 2 m' }],
    ['what was done', { immediateActions: 'Zone fermée' }],
    ['the victims', { victims: ['w-1', 'w-2'] }],
    ['the photos', { photoIds: ['f-1'] }],
  ])('never gives back the report kept when %s sent under its key is another', async (_what, over) => {
    const kept = port({ byRequestId: vi.fn(async () => row()) });
    await expect(report(kept, FOREMAN, accident(over))).rejects.toBeInstanceOf(HseRequestIdTakenException);
    expect(kept.create).not.toHaveBeenCalled();
  });

  it('refuses under its key a near miss sent again with a victim or a severity, and a report whose first words are kept no more', async () => {
    const nearMiss = accident({ kind: HseEventKind.NEAR_MISS, victims: undefined, severity: undefined });
    const kept = () => port({ byRequestId: vi.fn(async () => row({ kind: HseEventKind.NEAR_MISS, severity: null, victims: [] })) });
    expect(await report(kept(), FOREMAN, nearMiss)).toMatchObject({ replayed: true });
    for (const over of [{ victims: ['w-1'] }, { severity: HseSeverity.MEDICAL }]) {
      await expect(report(kept(), FOREMAN, { ...nearMiss, ...over })).rejects.toBeInstanceOf(HseRequestIdTakenException);
    }
    const gone = port({ byRequestId: vi.fn(async () => row({ version: 2 })), asReported: vi.fn(async () => null) });
    await expect(report(gone, FOREMAN, accident())).rejects.toBeInstanceOf(HseRequestIdTakenException);
  });

  it('gives back the report another request just wrote with the same photos, and refuses them when it was not this one', async () => {
    const refused = () => vi.fn(async () => { throw new HsePhotosRefusedException(); });
    const raced = port({ byRequestId: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(row({ photoIds: ['f-1'] })), create: refused() });
    expect(await report(raced, FOREMAN, accident({ photoIds: ['f-1'] }))).toMatchObject({ replayed: true });
    await expect(report(port({ create: refused() }), FOREMAN, accident({ photoIds: ['f-1'] }))).rejects.toBeInstanceOf(HsePhotosRefusedException);
  });

  it('compares what is sent again as it would be kept: an empty text, the victims’ order, a time ahead of the clock', async () => {
    const two = [{ workerId: 'w-2', name: 'Ali' }, { workerId: 'w-1', name: 'Sami' }];
    const kept = port({ byRequestId: vi.fn(async () => row({ victims: two, occurredAt: NOW, reportedAt: NOW })) });
    expect(await report(kept, FOREMAN, accident({ victims: ['w-1', 'w-2'], place: ' ', occurredAt: '2026-12-11T10:05:00Z' }))).toMatchObject({ replayed: true });
  });

  it('compares with what a report corrected since first said, never with its correction', async () => {
    const corrected = () => port({ byRequestId: vi.fn(async () => row({ version: 3, description: 'Chute de 2 m' })) });
    expect(await report(corrected(), FOREMAN, accident())).toMatchObject({ description: 'Chute de 2 m', replayed: true });
    await expect(report(corrected(), FOREMAN, accident({ description: 'Chute de 2 m' }))).rejects.toBeInstanceOf(HseRequestIdTakenException);
  });

  it('gives back the report another request just wrote under the key, and the refusal when it was not this one', async () => {
    const raced = port({
      byRequestId: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(row()),
      create: vi.fn(async () => {
        throw new HseRequestIdTakenException();
      }),
    });
    expect(await report(raced, FOREMAN, accident())).toMatchObject({ replayed: true });
    const lost = port({
      create: vi.fn(async () => {
        throw new HseRequestIdTakenException();
      }),
    });
    await expect(report(lost, FOREMAN, accident())).rejects.toBeInstanceOf(HseRequestIdTakenException);
    const victim = port({
      create: vi.fn(async () => {
        throw new VictimNotOnWorksiteException();
      }),
    });
    await expect(report(victim, FOREMAN, accident())).rejects.toBeInstanceOf(VictimNotOnWorksiteException);
    expect(victim.byRequestId).toHaveBeenCalledTimes(1);
  });

  it('refuses every field at once — the shared rules, a photo named twice, a plan line of another worksite', async () => {
    const hse = port({ taskOnWorksite: vi.fn(async () => false) });
    const refused = await report(hse, FOREMAN, accident({ victims: [], photoIds: ['f-1', 'f-1'], taskId: 't-1' })).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(HseEventRefusedException);
    expect((refused as HseEventRefusedException).fieldErrors!.map((e) => `${e.field}:${e.code}`).sort()).toEqual(
      [`victims:${HSE_ERRORS.victimsRequired}`, `photoIds:${HSE_ERRORS.invalid}`, `taskId:${HSE_ERRORS.invalid}`].sort(),
    );
    expect(hse.create).not.toHaveBeenCalled();
    // Too many photos says so, once.
    const many = await report(port(), FOREMAN, accident({ photoIds: ['1', '2', '3', '4', '5', '6', '7'] })).catch((error: unknown) => error);
    expect((many as HseEventRefusedException).fieldErrors!.map((e) => e.code)).toEqual([HSE_ERRORS.tooManyPhotos]);
  });

  it('refuses an outside party as the guard would, before the key is looked at', async () => {
    const hse = port({ byRequestId: vi.fn(async () => row()) });
    await expect(report(hse, { ...SAFETY, external: true }, accident())).rejects.toBeInstanceOf(ForbiddenException);
    expect(hse.byRequestId).not.toHaveBeenCalled();
  });
});

describe('reading the safety reports', () => {
  const list = (hse: HsePort, who: HseCaller) => new GetHseEventsHandler(hse, names).execute(new GetHseEventsQuery(who, SITE));
  const one = (hse: HsePort, who: HseCaller) => new GetHseEventHandler(hse, names).execute(new GetHseEventQuery(who, SITE, 'e-1'));

  it('lists all of them with names under hse:read, the author’s own without', async () => {
    const hse = port();
    expect((await list(hse, SAFETY))[0]!.victims).toEqual([{ workerId: 'w-1', name: 'Sami' }]);
    expect(hse.events).toHaveBeenLastCalledWith(SITE, undefined);
    expect((await list(hse, FOREMAN))[0]!.victims).toBeNull();
    expect(hse.events).toHaveBeenLastCalledWith(SITE, 'foreman');
  });

  it('refuses one with neither right, and an outside party whatever its profile', async () => {
    await expect(list(port(), caller('reader', Permission.WORKSITE_READ))).rejects.toBeInstanceOf(ForbiddenException);
    await expect(list(port(), { ...SAFETY, external: true })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(one(port(), { ...FOREMAN, external: true })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reads one: another’s, to an author, as unknown; its cancelling’s reason under hse:read only', async () => {
    await expect(one(port({ event: vi.fn(async () => row({ reportedById: 'other' })) }), FOREMAN)).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(one(port({ event: vi.fn(async () => null) }), SAFETY)).rejects.toBeInstanceOf(ResourceNotFoundException);
    const cancelled = port({ event: vi.fn(async () => row({ cancelledAt: NOW, cancelledById: 'safety', cancelReason: 'Doublon' })) });
    expect((await one(cancelled, SAFETY)).cancelled).toEqual({ at: NOW.toISOString(), byLabel: 'safety', reason: 'Doublon' });
    expect((await one(cancelled, FOREMAN)).cancelled).toEqual({ at: NOW.toISOString(), byLabel: 'safety', reason: null });
    // An erased account, or one the directory no longer names: no name.
    const erased = port({ event: vi.fn(async () => row({ reportedById: null, cancelledAt: NOW, cancelledById: 'ghost' })) });
    const unnamed: AccountNames = { names: vi.fn(async () => []) };
    expect(await new GetHseEventHandler(erased, unnamed).execute(new GetHseEventQuery(SAFETY, SITE, 'e-1'))).toMatchObject({ reportedByLabel: null, cancelled: { byLabel: null } });
  });
});

describe('the safety reports, stored', () => {
  const p2002 = new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 'x' });

  function prisma(held: { worker_id: string }[], create: () => Promise<unknown>) {
    const told = vi.fn(async () => ({}));
    const tx = {
      $queryRaw: vi.fn(async () => held),
      hseEvent: { create: vi.fn(create) },
      worksiteTask: { findUniqueOrThrow: vi.fn(async () => ({ id: 't-1', label: 'Tranchée' })) },
      activityEvent: { create: told },
    };
    return { client: { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) } as unknown as TenantPrismaClient, tx, told };
  }
  const { corrections: _corrections, photoIds: _photoIds, ...plain } = row();
  const stored = { ...plain, organizationId: 'org', versions: [], photos: [], victims: [{ workerId: 'w-2', worker: { name: 'Zied' } }, { workerId: 'w-1', worker: { name: 'Ali' } }] };
  const event: NewHseEvent = {
    organizationId: 'org',
    worksiteId: SITE,
    requestId: 'r-1',
    kind: HseEventKind.ACCIDENT,
    severity: HseSeverity.MEDICAL,
    occurredAt: NOW,
    taskId: null,
    place: null,
    description: 'Chute',
    immediateActions: null,
    reportedById: 'foreman',
    reportedAt: NOW,
    victims: ['w-1', 'w-2'],
    photoIds: [],
  };

  it('writes once every victim is held on the worksite, and reads them by name', async () => {
    const { client, tx, told } = prisma([{ worker_id: 'w-1' }, { worker_id: 'w-2' }], async () => stored);
    const written = await new HseRepository(client).create(event);
    expect(written.victims.map((v) => v.name)).toEqual(['Ali', 'Zied']);
    expect(tx.hseEvent.create).toHaveBeenCalledOnce();
    // Told in the same transaction: its kind, no name, no line when it names none.
    expect(told).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'hse.reported', subjectId: 'e-1', subjectLabel: null, taskId: null, params: { kind: HseEventKind.ACCIDENT } }),
    });
    const onLine = prisma([{ worker_id: 'w-1' }, { worker_id: 'w-2' }], async () => ({ ...stored, taskId: 't-1' }));
    await new HseRepository(onLine.client).create({ ...event, taskId: 't-1' });
    expect(onLine.told).toHaveBeenCalledWith({ data: expect.objectContaining({ taskId: 't-1', taskLabel: 'Tranchée' }) });
  });

  it('refuses a victim not held, writing nothing — and reads no assignment for a near miss', async () => {
    const missing = prisma([{ worker_id: 'w-1' }], async () => stored);
    await expect(new HseRepository(missing.client).create(event)).rejects.toBeInstanceOf(VictimNotOnWorksiteException);
    expect(missing.tx.hseEvent.create).not.toHaveBeenCalled();
    expect(missing.told).not.toHaveBeenCalled();
    const none = prisma([], async () => ({ ...stored, victims: [] }));
    await new HseRepository(none.client).create({ ...event, kind: HseEventKind.NEAR_MISS, severity: null, victims: [] });
    expect(none.tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('turns the key’s unique index into requestIdTaken, and lets anything else through', async () => {
    const taken = prisma([{ worker_id: 'w-1' }, { worker_id: 'w-2' }], async () => {
      throw p2002;
    });
    await expect(new HseRepository(taken.client).create(event)).rejects.toBeInstanceOf(HseRequestIdTakenException);
    const broken = prisma([{ worker_id: 'w-1' }, { worker_id: 'w-2' }], async () => {
      throw new Error('down');
    });
    await expect(new HseRepository(broken.client).create(event)).rejects.toThrow('down');
  });
});

describe('the end of keeping’s door', () => {
  it('is opened by no route: its setting is named nowhere in the code, until the keeping job', () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? files(join(dir, name)) : [join(dir, name)]));
    const naming = files(join(__dirname, '..', '..'))
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.spec.ts'))
      .filter((file) => /anonymise_(hse_event|safety_talk)/.test(readFileSync(file, 'utf8')));
    expect(naming).toEqual([]);
  });
});

describe('correcting and cancelling a safety report', () => {
  const MANAGER = caller('safety', Permission.HSE_MANAGE, Permission.HSE_READ);
  const sent = (over: Partial<ICorrectHseEvent> = {}): ICorrectHseEvent => ({
    kind: HseEventKind.ACCIDENT,
    severity: HseSeverity.MEDICAL,
    occurredAt: '2026-12-11T09:00:00.000Z',
    description: 'Chute',
    victims: ['w-1'],
    reason: 'Gravité revue',
    updatedAt: NOW.toISOString(),
    ...over,
  });
  const correct = (hse: HsePort, who: HseCaller, data: ICorrectHseEvent) => new CorrectHseEventHandler(hse, names).execute(new CorrectHseEventCommand('org', who, SITE, 'e-1', data));
  const cancel = (hse: HsePort, who: HseCaller, reason: string) => new CancelHseEventHandler(hse, names).execute(new CancelHseEventCommand('org', who, SITE, 'e-1', { reason }));

  it('corrects the whole report, against its reporting’s clock, and gives why under hse:read only', async () => {
    const hse = port({ event: vi.fn(async () => row({ reportedAt: new Date('2026-12-01T10:00:00Z') })) });
    const view = await correct(hse, MANAGER, sent({ occurredAt: '2026-12-01T09:00:00.000Z', place: '  ', immediateActions: 'Évacué' }));
    expect(hse.correct).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 'e-1', byId: 'safety', reason: 'Gravité revue', severity: HseSeverity.MEDICAL, place: null, immediateActions: 'Évacué', victims: ['w-1'], readAt: NOW }),
    );
    expect(view.corrections).toEqual([{ at: NOW.toISOString(), byLabel: 'safety', reason: 'Gravité revue' }]);
    const early = '2026-12-01T09:00:00.000Z';
    // After its reporting, by its own clock: refused, even though before now.
    await expect(correct(hse, MANAGER, sent())).rejects.toBeInstanceOf(HseEventRefusedException);
    // A near miss keeps no severity and no victim.
    await correct(hse, MANAGER, sent({ occurredAt: early, kind: HseEventKind.NEAR_MISS, severity: undefined, victims: undefined, taskId: 't-1' }));
    expect(hse.correct).toHaveBeenLastCalledWith(expect.objectContaining({ severity: null, victims: [], taskId: 't-1' }));
  });

  it('refuses in order: an outside party, an unknown report, no reason, the rules', async () => {
    const hse = port();
    await expect(correct(hse, { ...MANAGER, external: true }, sent())).rejects.toBeInstanceOf(ForbiddenException);
    await expect(correct(port({ event: vi.fn(async () => null) }), MANAGER, sent({ reason: '' }))).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(correct(hse, MANAGER, sent({ reason: ' ', severity: undefined }))).rejects.toMatchObject({ fieldErrors: [{ field: 'reason', code: HSE_ERRORS.reasonRequired }] });
    await expect(correct(hse, MANAGER, sent({ reason: 'x'.repeat(HSE_LIMITS.reasonMax + 1) }))).rejects.toMatchObject({
      fieldErrors: [{ field: 'reason', code: HSE_ERRORS.reasonTooLong, params: { max: HSE_LIMITS.reasonMax } }],
    });
    // Kept and counted trimmed: reasonMax characters between spaces pass.
    await correct(hse, MANAGER, sent({ reason: `  ${'r'.repeat(HSE_LIMITS.reasonMax)}  ` }));
    expect(hse.correct).toHaveBeenLastCalledWith(expect.objectContaining({ reason: 'r'.repeat(HSE_LIMITS.reasonMax) }));
    // reasonMax counts characters, not UTF-16 units.
    await correct(hse, MANAGER, sent({ reason: 'a' + '🦺'.repeat(HSE_LIMITS.reasonMax - 1) }));
    await expect(correct(hse, MANAGER, sent({ severity: undefined }))).rejects.toBeInstanceOf(HseEventRefusedException);
    await expect(correct(hse, MANAGER, sent({ photoIds: ['p-1', 'p-1'] }))).rejects.toMatchObject({ fieldErrors: [{ field: 'photoIds', code: HSE_ERRORS.invalid }] });
    await expect(correct(port({ taskOnWorksite: vi.fn(async () => false) }), MANAGER, sent({ taskId: 't-9' }))).rejects.toMatchObject({ fieldErrors: [{ field: 'taskId' }] });
    expect(hse.correct).toHaveBeenCalledTimes(2);
    // Gone between the read and the lock: 404.
    await expect(correct(port({ correct: vi.fn(async () => null) }), MANAGER, sent())).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('cancels with why, refusing an outside party, an unknown report, no reason', async () => {
    const hse = port();
    const view = await cancel(hse, MANAGER, '  Doublon ');
    expect(hse.cancel).toHaveBeenCalledWith({ organizationId: 'org', worksiteId: SITE, eventId: 'e-1', byId: 'safety', reason: 'Doublon' });
    expect(view.cancelled).toEqual({ at: NOW.toISOString(), byLabel: 'safety', reason: 'Doublon' });
    await expect(cancel(hse, { ...MANAGER, external: true }, 'Doublon')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(cancel(port({ event: vi.fn(async () => null) }), MANAGER, 'Doublon')).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(cancel(hse, MANAGER, '')).rejects.toMatchObject({ fieldErrors: [{ field: 'reason', code: HSE_ERRORS.cancelNeedsReason }] });
    await expect(cancel(port({ cancel: vi.fn(async () => null) }), MANAGER, 'Doublon')).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(new HseReasonRefusedException(HSE_ERRORS.reasonRequired).fieldErrors).toEqual([expect.not.objectContaining({ params: expect.anything() })]);
  });
});

describe('a safety report changed, stored', () => {
  const before = { id: 'e-1', organizationId: 'org', worksiteId: SITE, version: 1, kind: 'accident', severity: 'first_aid', occurredAt: NOW, taskId: null, place: 'PK 2', description: 'Chute', immediateActions: null, cancelledAt: null, updatedAt: NOW, victims: [{ workerId: 'w-2' }, { workerId: 'w-1' }], photos: [] as { fileId: string }[] };
  const { corrections: _c, photoIds: _p, ...plain } = row();
  const after = { ...plain, organizationId: 'org', versions: [], photos: [], victims: [] };
  function prisma(found: object | null, held: { worker_id: string }[] = [{ worker_id: 'w-3' }]) {
    const tx = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => (strings.join('').includes('FOR UPDATE') ? (found ? [{ id: 'e-1' }] : []) : held)),
      hseEvent: { findUniqueOrThrow: vi.fn(async (args: { include: object }) => ('versions' in args.include ? after : found)), update: vi.fn(async () => after) },
      hseEventVersion: { create: vi.fn(async () => ({})) },
      hseEventVictim: { deleteMany: vi.fn(async () => ({})), createMany: vi.fn(async () => ({})) },
    };
    return { client: { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)) } as unknown as TenantPrismaClient, tx };
  }
  const correction = { organizationId: 'org', worksiteId: SITE, eventId: 'e-1', readAt: NOW, byId: 'safety', reason: 'Revu', kind: HseEventKind.ACCIDENT, severity: HseSeverity.MEDICAL, occurredAt: NOW, taskId: null, place: null, description: 'Chute', immediateActions: null, victims: ['w-1', 'w-3'], photoIds: [] };

  it('keeps the version first, then the report, then its victims — added and taken away', async () => {
    const { client, tx } = prisma(before);
    await new HseRepository(client).correct(correction);
    expect(tx.hseEventVersion.create).toHaveBeenCalledWith({ data: expect.objectContaining({ version: 1, place: 'PK 2', victimIds: ['w-1', 'w-2'], byId: 'safety', reason: 'Revu' }) });
    expect(tx.hseEvent.update).toHaveBeenCalledWith({ where: { id: 'e-1' }, data: expect.objectContaining({ version: 2, severity: HseSeverity.MEDICAL }) });
    expect(tx.hseEventVictim.deleteMany).toHaveBeenCalledWith({ where: { eventId: 'e-1', workerId: { notIn: ['w-1', 'w-3'] } } });
    expect(tx.hseEventVictim.createMany).toHaveBeenCalledWith({ data: [{ eventId: 'e-1', workerId: 'w-3', organizationId: 'org', worksiteId: SITE }] });
    expect(tx.hseEventVersion.create.mock.invocationCallOrder[0]).toBeLessThan(tx.hseEvent.update.mock.invocationCallOrder[0]!);
    // The same victims, none on the worksite any more: none added, none asked for.
    const same = prisma(before, []);
    await new HseRepository(same.client).correct({ ...correction, victims: ['w-1', 'w-2'] });
    expect(same.tx.hseEventVictim.createMany).not.toHaveBeenCalled();
    expect(same.tx.hseEvent.update).toHaveBeenCalledTimes(1);
  });

  it('refuses a report changed since read, cancelled, or an added victim not held; null for none', async () => {
    await expect(new HseRepository(prisma(before).client).correct({ ...correction, readAt: new Date(0) })).rejects.toBeInstanceOf(HseStaleException);
    const cancelled = prisma({ ...before, cancelledAt: NOW });
    await expect(new HseRepository(cancelled.client).correct(correction)).rejects.toBeInstanceOf(HseStaleException);
    await expect(new HseRepository(cancelled.client).cancel({ organizationId: 'org', worksiteId: SITE, eventId: 'e-1', byId: 's', reason: 'r' })).rejects.toBeInstanceOf(HseStaleException);
    const missing = prisma(before, []);
    await expect(new HseRepository(missing.client).correct(correction)).rejects.toBeInstanceOf(VictimNotOnWorksiteException);
    expect(missing.tx.hseEventVersion.create).not.toHaveBeenCalled();
    expect(await new HseRepository(prisma(null).client).correct(correction)).toBeNull();
    expect(await new HseRepository(prisma(null).client).cancel({ organizationId: 'org', worksiteId: SITE, eventId: 'e-1', byId: 's', reason: 'r' })).toBeNull();
    const open = prisma(before);
    await new HseRepository(open.client).cancel({ organizationId: 'org', worksiteId: SITE, eventId: 'e-1', byId: 's', reason: 'r' });
    expect(open.tx.hseEvent.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ cancelledById: 's', cancelReason: 'r' }) }));
  });
});

describe('a safety report’s photos', () => {
  const linked = { url: 'https://store/x?sig=1', expiresAt: NOW.toISOString() };
  const files = (link: typeof linked | null = linked) => ({ signedLink: vi.fn(async () => link) }) as unknown as FileStore & { signedLink: ReturnType<typeof vi.fn> };
  const ask = (hse: HsePort, store: FileStore, who: HseCaller) => new GetHsePhotoLinkHandler(hse, store).execute(new GetHsePhotoLinkQuery(who, SITE, 'e-1', 'f-1'));

  it('links a photo of the report under hse:read, read as one of its own at the asking', async () => {
    const hse = port();
    const store = files();
    expect(await ask(hse, store, SAFETY)).toEqual({ id: 'f-1', ...linked });
    expect(hse.hasPhoto).toHaveBeenCalledWith(SITE, 'e-1', 'f-1');
    expect(store.signedLink).toHaveBeenCalledWith('f-1', SITE, 'hse_photo');
  });

  it('refuses the author, an outside party; answers 404 for a photo not of the report or a file gone', async () => {
    const store = files();
    await expect(ask(port(), store, FOREMAN)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ask(port(), store, { ...SAFETY, external: true })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ask(port({ hasPhoto: vi.fn(async () => false) }), store, SAFETY)).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(store.signedLink).not.toHaveBeenCalled();
    await expect(ask(port(), files(null), SAFETY)).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('shows the photos under hse:read, their count to the author', async () => {
    const hse = port({ event: vi.fn(async () => row({ photoIds: ['f-2', 'f-1'] })) });
    const one = (who: HseCaller) => new GetHseEventHandler(hse, names).execute(new GetHseEventQuery(who, SITE, 'e-1'));
    expect(await one(SAFETY)).toMatchObject({ photos: [{ id: 'f-2' }, { id: 'f-1' }], photoCount: 2 });
    expect(await one(FOREMAN)).toMatchObject({ photos: null, photoCount: 2 });
  });

  it('sends the photos to the writing, the report’s and a correction’s', async () => {
    const hse = port();
    await report(hse, FOREMAN, accident({ photoIds: ['f-1', 'f-2'] }));
    expect(hse.create).toHaveBeenCalledWith(expect.objectContaining({ photoIds: ['f-1', 'f-2'] }));
    await report(hse, FOREMAN, accident({ requestId: 'r-2' }));
    expect(hse.create).toHaveBeenLastCalledWith(expect.objectContaining({ photoIds: [] }));
  });
});

describe('a safety report’s photos, stored', () => {
  function prisma(files: { id: string }[], attached: number, before: object | null = null) {
    const tx = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray) => {
        const sql = strings.join('');
        if (sql.includes('FROM "public"."files"')) return files;
        if (sql.includes('hse_event_photos')) return [{ n: attached }];
        if (sql.includes('FOR UPDATE')) return before ? [{ id: 'e-1' }] : [];
        return [{ worker_id: 'w-1' }];
      }),
      hseEvent: { create: vi.fn(async () => stored), findUniqueOrThrow: vi.fn(async (args: { include: object }) => ('versions' in args.include ? stored : before)), update: vi.fn(async () => stored) },
      hseEventVersion: { create: vi.fn(async () => ({})) },
      hseEventVictim: { deleteMany: vi.fn(async () => ({})), createMany: vi.fn(async () => ({})) },
      hseEventPhoto: { createMany: vi.fn(async () => ({})) },
      worksiteTask: { findUniqueOrThrow: vi.fn() },
      activityEvent: { create: vi.fn(async () => ({})) },
    };
    return { client: { $transaction: vi.fn(async (work: (t: typeof tx) => unknown) => work(tx)), hseEventPhoto: { count: vi.fn(async () => attached) } } as unknown as TenantPrismaClient, tx };
  }
  const { corrections: _c, photoIds: _p, ...plain } = row();
  const stored = { ...plain, organizationId: 'org', versions: [], photos: [{ fileId: 'f-1' }], victims: [] };
  const event: NewHseEvent = { organizationId: 'org', worksiteId: SITE, requestId: 'r-1', kind: HseEventKind.NEAR_MISS, severity: null, occurredAt: NOW, taskId: null, place: null, description: 'x', immediateActions: null, reportedById: 'foreman', reportedAt: NOW, victims: [], photoIds: ['f-1', 'f-2'] };

  it('attaches the sender’s free photos in their order; refuses one not held or attached already', async () => {
    const ok = prisma([{ id: 'f-1' }, { id: 'f-2' }], 0);
    const written = await new HseRepository(ok.client).create(event);
    expect(written.photoIds).toEqual(['f-1']);
    expect(ok.tx.hseEvent.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ photos: { create: [{ fileId: 'f-1', position: 0 }, { fileId: 'f-2', position: 1 }] } }) }));
    await expect(new HseRepository(prisma([{ id: 'f-1' }], 0).client).create(event)).rejects.toBeInstanceOf(HsePhotosRefusedException);
    const taken = prisma([{ id: 'f-1' }, { id: 'f-2' }], 1);
    await expect(new HseRepository(taken.client).create(event)).rejects.toBeInstanceOf(HsePhotosRefusedException);
    expect(taken.tx.hseEvent.create).not.toHaveBeenCalled();
  });

  it('adds photos after the report’s own, never leaving one out, keeping those it had in the version', async () => {
    const before = { id: 'e-1', organizationId: 'org', worksiteId: SITE, version: 1, kind: 'near_miss', severity: null, occurredAt: NOW, taskId: null, place: null, description: 'x', immediateActions: null, cancelledAt: null, updatedAt: NOW, victims: [], photos: [{ fileId: 'f-1' }] };
    const correction = { organizationId: 'org', worksiteId: SITE, eventId: 'e-1', readAt: NOW, byId: 'safety', reason: 'r', kind: HseEventKind.NEAR_MISS, severity: null, occurredAt: NOW, taskId: null, place: null, description: 'x', immediateActions: null, victims: [], photoIds: ['f-1', 'f-3'] };
    const ok = prisma([{ id: 'f-3' }], 0, before);
    await new HseRepository(ok.client).correct(correction);
    expect(ok.tx.hseEventVersion.create).toHaveBeenCalledWith({ data: expect.objectContaining({ photoIds: ['f-1'] }) });
    expect(ok.tx.hseEventPhoto.createMany).toHaveBeenCalledWith({ data: [{ fileId: 'f-3', eventId: 'e-1', organizationId: 'org', worksiteId: SITE, position: 1 }] });
    // In any order: the same set, or more.
    const swapped = prisma([{ id: 'f-3' }], 0, before);
    await new HseRepository(swapped.client).correct({ ...correction, photoIds: ['f-3', 'f-1'] });
    expect(swapped.tx.hseEventPhoto.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ fileId: 'f-3', position: 1 })] });
    for (const photoIds of [[], ['f-3']]) {
      await expect(new HseRepository(prisma([{ id: 'f-3' }], 0, before).client).correct({ ...correction, photoIds })).rejects.toMatchObject({ fieldErrors: [{ field: 'photoIds', code: HSE_ERRORS.photoRemoved }] });
    }
    // None added: nothing locked, nothing written.
    const same = prisma([], 0, before);
    await new HseRepository(same.client).correct({ ...correction, photoIds: ['f-1'] });
    expect(same.tx.hseEventPhoto.createMany).not.toHaveBeenCalled();
  });

  it('reads a photo as the report’s, of its worksite', async () => {
    const { client } = prisma([], 1);
    expect(await new HseRepository(client).hasPhoto(SITE, 'e-1', 'f-1')).toBe(true);
    expect((client as unknown as { hseEventPhoto: { count: ReturnType<typeof vi.fn> } }).hseEventPhoto.count).toHaveBeenCalledWith({ where: { fileId: 'f-1', eventId: 'e-1', worksiteId: SITE } });
  });
});

describe('whom an accident may name', () => {
  // 10:00 UTC, 11:00 in Tunis: the site's day is the 11th.
  const ask = (hse: HsePort, who: HseCaller, date: string | undefined) => new GetHseTeamHandler(hse).execute(new GetHseTeamQuery('org', who, SITE, date, NOW));

  it('lists the team assigned as it is read, by name then id — the trade of two of the same name, and no other field', async () => {
    const extra = { workerId: 'w-9', name: 'Zied', qualification: 'Grutier', rate: 40_000n, phone: '+216' };
    const sami = (workerId: string, qualification: string | null) => ({ workerId, name: 'Sami', qualification, rate: 40_000n, phone: '+216' });
    const hse = port({ team: vi.fn(async () => [extra, sami('w-2', 'Maçon'), sami('w-1', 'Coffreur'), sami('w-3', null), sami('w-4', null)]) });
    const team = await ask(hse, FOREMAN, '2026-12-11');
    expect(team).toEqual([
      { workerId: 'w-1', name: 'Sami', qualification: 'Coffreur' },
      { workerId: 'w-2', name: 'Sami', qualification: 'Maçon' },
      { workerId: 'w-3', name: 'Sami', alike: true },
      { workerId: 'w-4', name: 'Sami', alike: true },
      { workerId: 'w-9', name: 'Zied' },
    ]);
    expect(hse.team).toHaveBeenCalledWith('org', SITE);
  });

  it('refuses an outside party and one without hse:report on the worksite, before the day', async () => {
    const hse = port();
    await expect(ask(hse, { ...FOREMAN, external: true }, '2026-12-11')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ask(hse, caller('reader', Permission.HSE_READ), undefined)).rejects.toBeInstanceOf(ForbiddenException);
    expect(hse.team).not.toHaveBeenCalled();
  });

  it('takes a day from occurredDaysMax back to the site’s today; refuses none, no day, or out of range', async () => {
    const hse = port();
    await ask(hse, FOREMAN, '2026-12-04');
    for (const date of [undefined, '', '2026-02-30', '2026-12-11T00:00:00Z']) {
      await expect(ask(hse, FOREMAN, date)).rejects.toMatchObject({ fieldErrors: [{ field: 'date', code: HSE_ERRORS.invalid }] });
    }
    for (const date of ['2026-12-03', '2026-12-12']) {
      await expect(ask(hse, FOREMAN, date)).rejects.toMatchObject({ fieldErrors: [{ field: 'date', code: HSE_ERRORS.reportDateOutOfRange, params: { max: HSE_LIMITS.occurredDaysMax } }] });
    }
    expect(hse.team).toHaveBeenCalledOnce();
  });

  it('reads the team from the very query the writing checks its victims with, unheld', async () => {
    const queryRaw = vi.fn(async () => [{ worker_id: 'w-1', name: 'Ali', qualification: 'Maçon' }, { worker_id: 'w-1', name: 'Ali', qualification: 'Maçon' }]);
    const team = await new HseRepository({ $queryRaw: queryRaw } as unknown as TenantPrismaClient).team('org', SITE);
    expect(team).toEqual([{ workerId: 'w-1', name: 'Ali', qualification: 'Maçon' }]);
    const sql = (queryRaw.mock.calls[0] as unknown as [TemplateStringsArray])[0].join('?');
    expect(sql).toContain('"deleted_at" IS NULL');
  });
});
