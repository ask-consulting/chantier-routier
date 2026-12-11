import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { HSE_ERRORS, HseEventKind, HseSeverity, Permission, type IAccessGrant, type ICreateHseEvent } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import type { AccountNames } from '@shared/accounts/account-names.port';
import {
  GetHseEventHandler,
  GetHseEventQuery,
  GetHseEventsHandler,
  GetHseEventsQuery,
  type HseCaller,
  ReportHseEventCommand,
  ReportHseEventHandler,
} from './application/hse.handlers';
import { HseEventRefusedException, HseRequestIdTakenException, VictimNotOnWorksiteException } from './domain/hse.exceptions';
import type { HseEventRow, HsePort, NewHseEvent } from './domain/hse.port';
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
    victims: [{ workerId: 'w-1', name: 'Sami' }],
    ...over,
  };
}

function port(over: Partial<HsePort> = {}): HsePort {
  return {
    byRequestId: vi.fn(async () => null),
    event: vi.fn(async () => row()),
    events: vi.fn(async () => [row()]),
    taskOnWorksite: vi.fn(async () => true),
    create: vi.fn(async (event: NewHseEvent) => row({ requestId: event.requestId, reportedById: event.reportedById })),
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
    expect(await report(kept, FOREMAN, accident({ occurredAt: '2020-01-01T00:00:00Z' }))).toMatchObject({ id: 'e-1', replayed: true });
    expect(kept.create).not.toHaveBeenCalled();
    await expect(report(port({ byRequestId: vi.fn(async () => row({ reportedById: 'other' })) }), FOREMAN, accident())).rejects.toBeInstanceOf(HseRequestIdTakenException);
    await expect(report(port({ byRequestId: vi.fn(async () => row({ worksiteId: 'site-2' })) }), FOREMAN, accident())).rejects.toBeInstanceOf(HseRequestIdTakenException);
    // An erased author's key: theirs no more, nobody's to resend.
    await expect(report(port({ byRequestId: vi.fn(async () => row({ reportedById: null })) }), FOREMAN, accident())).rejects.toBeInstanceOf(HseRequestIdTakenException);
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

  it('refuses every field at once — the shared rules, a photo before HSE-3, a plan line of another worksite', async () => {
    const hse = port({ taskOnWorksite: vi.fn(async () => false) });
    const refused = await report(hse, FOREMAN, accident({ victims: [], photoIds: ['f-1'], taskId: 't-1' })).catch((error: unknown) => error);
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
  const stored = { ...row(), organizationId: 'org', victims: [{ workerId: 'w-2', worker: { name: 'Zied' } }, { workerId: 'w-1', worker: { name: 'Ali' } }] };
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
    victims: ['w-1', 'w-2'],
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
      .filter((file) => readFileSync(file, 'utf8').includes('anonymise_hse_event'));
    expect(naming).toEqual([]);
  });
});
