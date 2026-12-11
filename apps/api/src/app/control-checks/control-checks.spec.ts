import { Prisma } from '@prisma/client';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ControlResult, type ICreateControlCheck } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { ActivityLog } from '@shared/activity/activity-log';
import type { TenantPrismaClient } from '@shared/prisma/tenant-prisma.client';
import { GetControlChecksHandler, GetControlChecksQuery, RecordControlCheckCommand, RecordControlCheckHandler } from './application/control-check.handlers';
import { boundCheckedAt, checkDigest } from './domain/control-check-rules';
import {
  ControlClientIdTakenException,
  ControlPhotoGoneException,
  ControlPhotoTakenException,
  InvalidControlCheckException,
  NotAControlException,
} from './domain/control-check.exceptions';
import type { ControlCheckPort, ControlCheckRow } from './domain/control-check.port';
import { ControlCheckRepository } from './infrastructure/control-check.repository';

const DAY = 86_400_000;

describe('the time of a check', () => {
  const received = new Date('2026-12-07T10:00:00Z');
  it('keeps a time within bounds', () => {
    const sent = new Date('2026-12-06T10:00:00Z');
    expect(boundCheckedAt(sent, received)).toEqual({ checkedAt: sent, adjusted: false });
    expect(boundCheckedAt(received, received)).toEqual({ checkedAt: received, adjusted: false });
    const earliest = new Date(received.getTime() - 8 * DAY);
    expect(boundCheckedAt(earliest, received)).toEqual({ checkedAt: earliest, adjusted: false });
  });
  it('brings a time ahead back to the reception, one too old to eight days before', () => {
    expect(boundCheckedAt(new Date(received.getTime() + 1), received)).toEqual({ checkedAt: received, adjusted: true });
    expect(boundCheckedAt(new Date(received.getTime() - 8 * DAY - 1), received)).toEqual({ checkedAt: new Date(received.getTime() - 8 * DAY), adjusted: true });
  });
  it('recognises a request by everything it said, its time included', () => {
    const sent = { taskId: 't', result: 'accepted', comment: null, photoFileIds: ['a', 'b'], checkedAt: '2026-12-07T09:00:00Z' };
    expect(checkDigest(sent)).toBe(checkDigest({ ...sent }));
    expect(checkDigest(sent)).not.toBe(checkDigest({ ...sent, checkedAt: '2026-12-07T09:00:01Z' }));
    expect(checkDigest(sent)).not.toBe(checkDigest({ ...sent, photoFileIds: ['b', 'a'] }));
    expect(checkDigest(sent)).not.toBe(checkDigest({ ...sent, taskId: 'u' }));
  });
});

const row = (over: Partial<ControlCheckRow> = {}): ControlCheckRow => ({
  id: 'c1',
  taskId: 't',
  result: ControlResult.ACCEPTED,
  comment: null,
  photoFileIds: ['f1', 'f2'],
  checkedById: 'me',
  checkedByLabel: 'Sami',
  checkedAt: '2026-12-07T09:00:00.000Z',
  clockAdjusted: false,
  receivedAt: '2026-12-07T09:01:00.000Z',
  ...over,
});

describe('recording a check', () => {
  const checks = {
    taskFacts: vi.fn(),
    findByClientId: vi.fn(),
    photoFiles: vi.fn(),
    create: vi.fn(),
    history: vi.fn(),
  } satisfies Record<keyof ControlCheckPort, unknown>;
  // A file purged meanwhile has no link: it is left out.
  const files = { signedLink: vi.fn(async (id: string) => (id === 'gone' ? null : { url: `u/${id}`, expiresAt: 'x' })) };
  const accounts = { activeNames: vi.fn(async () => [{ id: 'me', firstName: 'Sami', lastName: 'Ben Ali' }]) };
  const handler = new RecordControlCheckHandler(checks as unknown as ControlCheckPort, files as never, accounts as never);
  const data = (over: Partial<ICreateControlCheck> = {}): ICreateControlCheck => ({
    result: ControlResult.ACCEPTED,
    comment: null,
    photoFileIds: ['f1', 'f2'],
    checkedAt: '2026-12-07T09:00:00.000Z',
    clientId: 'k',
    ...over,
  });
  const record = (over: Partial<ICreateControlCheck> = {}) => handler.execute(new RecordControlCheckCommand('org', 'me', 't', data(over)));
  const digest = checkDigest({ taskId: 't', result: 'accepted', comment: null, photoFileIds: ['f1', 'f2'], checkedAt: '2026-12-07T09:00:00.000Z' });

  beforeEach(() => {
    vi.clearAllMocks();
    checks.taskFacts.mockResolvedValue({ worksiteId: 'ws', isControl: true });
    checks.findByClientId.mockResolvedValue(null);
    checks.photoFiles.mockResolvedValue([
      { id: 'f1', taken: false },
      { id: 'f2', taken: false },
    ]);
    checks.create.mockResolvedValue(row());
  });

  it('records it with its links and the author named', async () => {
    const result = await record();
    expect(result.replayed).toBe(false);
    expect(result.check.photos).toEqual([
      { fileId: 'f1', url: 'u/f1', expiresAt: 'x' },
      { fileId: 'f2', url: 'u/f2', expiresAt: 'x' },
    ]);
    expect(checks.photoFiles).toHaveBeenCalledWith(['f1', 'f2'], 'ws', 'me');
    expect(checks.create.mock.calls[0]![0]).toMatchObject({ worksiteId: 'ws', taskId: 't', author: { id: 'me' }, requestDigest: digest, clientId: 'k' });
    expect(files.signedLink).toHaveBeenCalledWith('f1', 'ws', 'control_photo');
  });

  it('answers 404 for a line it cannot see', async () => {
    checks.taskFacts.mockResolvedValue(null);
    await expect(record()).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('gives back the same request under its key before any other check, leaving out a purged photo', async () => {
    checks.taskFacts.mockResolvedValue({ worksiteId: 'ws', isControl: false });
    checks.findByClientId.mockResolvedValue({ check: row({ photoFileIds: ['f1', 'gone'] }), authorId: 'me', requestDigest: digest });
    const result = await record();
    expect(result.replayed).toBe(true);
    expect(result.check.photos.map((photo) => photo.fileId)).toEqual(['f1']);
    expect(checks.create).not.toHaveBeenCalled();
  });

  it('refuses the key used by another author or for another request', async () => {
    checks.findByClientId.mockResolvedValue({ check: row(), authorId: 'someone', requestDigest: digest });
    await expect(record()).rejects.toBeInstanceOf(ControlClientIdTakenException);
    checks.findByClientId.mockResolvedValue({ check: row(), authorId: 'me', requestDigest: 'other' });
    await expect(record()).rejects.toBeInstanceOf(ControlClientIdTakenException);
  });

  it('refuses a line that is no control', async () => {
    checks.taskFacts.mockResolvedValue({ worksiteId: 'ws', isControl: false });
    await expect(record()).rejects.toBeInstanceOf(NotAControlException);
  });

  it('refuses a photo named twice, one not there, one already taken', async () => {
    await expect(record({ photoFileIds: ['f1', 'f1'] })).rejects.toBeInstanceOf(InvalidControlCheckException);
    checks.photoFiles.mockResolvedValueOnce([{ id: 'f1', taken: false }]);
    await expect(record()).rejects.toBeInstanceOf(ControlPhotoGoneException);
    checks.photoFiles.mockResolvedValueOnce([
      { id: 'f1', taken: false },
      { id: 'f2', taken: true },
    ]);
    await expect(record()).rejects.toBeInstanceOf(ControlPhotoTakenException);
    expect(checks.create).not.toHaveBeenCalled();
  });

  it('wants a refusal to say why, and keeps a blank comment as none', async () => {
    await expect(record({ result: ControlResult.REFUSED, comment: null })).rejects.toBeInstanceOf(InvalidControlCheckException);
    await expect(record({ result: ControlResult.REFUSED, comment: ' \n ' })).rejects.toBeInstanceOf(InvalidControlCheckException);
    await record({ comment: '   ' });
    expect(checks.create.mock.calls[0]![0].comment).toBeNull();
    await record({ result: ControlResult.REFUSED, comment: 'Trop bas' });
    expect(checks.create.mock.calls[1]![0]).toMatchObject({ result: ControlResult.REFUSED, comment: 'Trop bas' });
  });

  it('gives back the check another request took at the same time under the same key', async () => {
    checks.create.mockRejectedValue(new ControlClientIdTakenException());
    checks.findByClientId.mockResolvedValueOnce(null).mockResolvedValueOnce({ check: row(), authorId: 'me', requestDigest: digest });
    await expect(record()).resolves.toMatchObject({ replayed: true });
  });

  it('gives back the check another request took at the same time, when its photos are found taken already', async () => {
    // The other request committed between the replay looked for and the photos read.
    checks.photoFiles.mockResolvedValueOnce([
      { id: 'f1', taken: true },
      { id: 'f2', taken: true },
    ]);
    checks.findByClientId.mockResolvedValueOnce(null).mockResolvedValueOnce({ check: row(), authorId: 'me', requestDigest: digest });
    await expect(record()).resolves.toMatchObject({ replayed: true });
    expect(checks.create).not.toHaveBeenCalled();
    // Or at the write, on the photos.
    checks.create.mockRejectedValueOnce(new ControlPhotoTakenException());
    checks.findByClientId.mockResolvedValueOnce(null).mockResolvedValueOnce({ check: row(), authorId: 'me', requestDigest: digest });
    await expect(record()).resolves.toMatchObject({ replayed: true });
  });

  it('keeps the photos refused when nothing was taken under the key, and the key refused to another request', async () => {
    checks.photoFiles.mockResolvedValueOnce([
      { id: 'f1', taken: false },
      { id: 'f2', taken: true },
    ]);
    await expect(record()).rejects.toBeInstanceOf(ControlPhotoTakenException);
    checks.create.mockRejectedValueOnce(new ControlPhotoTakenException());
    await expect(record()).rejects.toBeInstanceOf(ControlPhotoTakenException);
    // Taken under the key by another request: that refusal, not the photos'.
    checks.photoFiles.mockResolvedValueOnce([{ id: 'f1', taken: true }, { id: 'f2', taken: true }]);
    checks.findByClientId.mockResolvedValueOnce(null).mockResolvedValueOnce({ check: row(), authorId: 'me', requestDigest: 'another' });
    await expect(record()).rejects.toBeInstanceOf(ControlClientIdTakenException);
  });

  it('passes on any other failure, and the clash when nothing is found under the key', async () => {
    checks.create.mockRejectedValueOnce(new ControlClientIdTakenException());
    await expect(record()).rejects.toBeInstanceOf(ControlClientIdTakenException);
    const broken = new Error('down');
    checks.create.mockRejectedValueOnce(broken);
    await expect(record()).rejects.toBe(broken);
  });
});

describe('reading the checks of a line', () => {
  it('gives them with their links, and 404 for a line it cannot see', async () => {
    const checks = { taskFacts: vi.fn(), history: vi.fn(async () => [row()]) };
    const files = { signedLink: vi.fn(async (id: string) => ({ url: `u/${id}`, expiresAt: 'x' })) };
    const handler = new GetControlChecksHandler(checks as never, files as never);
    checks.taskFacts.mockResolvedValueOnce({ worksiteId: 'ws', isControl: true });
    const [check] = await handler.execute(new GetControlChecksQuery('t'));
    expect(check?.photos).toHaveLength(2);
    expect(checks.history).toHaveBeenCalledWith('t');
    checks.taskFacts.mockResolvedValueOnce(null);
    await expect(handler.execute(new GetControlChecksQuery('t'))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});

describe('the controls repository', () => {
  const stored = {
    id: 'c1',
    taskId: 't',
    result: 'accepted',
    comment: null,
    checkedById: 'me',
    checkedByLabel: 'Sami',
    checkedAt: new Date('2026-12-07T09:00:00Z'),
    clockAdjusted: false,
    receivedAt: new Date('2026-12-07T09:01:00Z'),
    requestDigest: 'd',
    photos: [{ fileId: 'f1' }],
  };
  const tx = { $queryRaw: vi.fn(), worksiteTask: { findUniqueOrThrow: vi.fn(), update: vi.fn(), count: vi.fn(async () => 0) }, controlCheck: { create: vi.fn() } };
  const prisma = {
    worksiteTask: { findFirst: vi.fn() },
    controlCheck: { findFirst: vi.fn(), findMany: vi.fn() },
    storedFile: { findMany: vi.fn() },
    $transaction: (work: (client: typeof tx) => Promise<unknown>) => work(tx),
  };
  const repository = new ControlCheckRepository(prisma as unknown as TenantPrismaClient);
  const clash = (target: unknown) => new Prisma.PrismaClientKnownRequestError('unique', { code: 'P2002', clientVersion: 't', meta: { target } });
  const newCheck = {
    organizationId: 'org',
    worksiteId: 'ws',
    taskId: 't',
    result: ControlResult.ACCEPTED,
    comment: null,
    photoFileIds: ['f1'],
    author: { id: 'me', label: 'Sami' },
    sentAt: new Date(Date.now() - 60_000),
    clientId: 'k',
    requestDigest: 'd',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    tx.worksiteTask.findUniqueOrThrow.mockResolvedValue({ organizationId: 'org-row', worksiteId: 'ws-row', label: 'Couche de base', _count: { contractItems: 0 } });
    tx.controlCheck.create.mockResolvedValue(stored);
    tx.$queryRaw.mockResolvedValue([{ id: 't' }]);
    vi.spyOn(ActivityLog, 'record').mockResolvedValue();
  });

  it('tells the feed in the check’s transaction, on the task’s company: the result and how many photos, never the comment', async () => {
    await repository.create({ ...newCheck, comment: 'Fissure au PK 3' });
    expect(ActivityLog.record).toHaveBeenCalledWith(tx, 'org-row', {
      worksiteId: 'ws-row',
      kind: 'control.checked',
      occurredAt: stored.checkedAt,
      actorId: 'me',
      task: { id: 't', label: 'Couche de base' },
      subject: { id: 'c1', label: null },
      params: { result: ControlResult.ACCEPTED, photoCount: 1 },
    });
  });

  it('locks the line first, naming the company, and takes the time once it holds it', async () => {
    const before = Date.now();
    await repository.create({ ...newCheck, sentAt: new Date(before + DAY) });
    const [sql, ...args] = tx.$queryRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    expect(sql.join('?')).toContain('"organization_id" = ?::uuid');
    expect(sql.join('?')).toContain('FOR UPDATE');
    expect(args).toEqual(['t', 'org']);
    const data = tx.controlCheck.create.mock.calls[0]![0].data;
    expect(data.receivedAt.getTime()).toBeGreaterThanOrEqual(before);
    // A phone ahead of the server: brought back to the reception, and said.
    expect(data).toMatchObject({ checkedAt: data.receivedAt, clockAdjusted: true });
    expect(tx.$queryRaw.mock.invocationCallOrder[0]!).toBeLessThan(tx.controlCheck.create.mock.invocationCallOrder[0]!);
  });

  it('answers 404 for a line gone before the lock, and writes nothing', async () => {
    tx.$queryRaw.mockResolvedValueOnce([]);
    await expect(repository.create(newCheck)).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(tx.controlCheck.create).not.toHaveBeenCalled();
  });

  it('reads a line’s facts on a live worksite, a key’s check, and the history newest first', async () => {
    prisma.worksiteTask.findFirst.mockResolvedValue({ worksiteId: 'ws', isControl: true });
    await expect(repository.taskFacts('t')).resolves.toEqual({ worksiteId: 'ws', isControl: true });
    expect(prisma.worksiteTask.findFirst.mock.calls[0]![0].where).toEqual({ id: 't', worksite: { deletedAt: null } });

    prisma.controlCheck.findFirst.mockResolvedValueOnce(stored).mockResolvedValueOnce(null);
    await expect(repository.findByClientId('k')).resolves.toMatchObject({ authorId: 'me', requestDigest: 'd', check: { photoFileIds: ['f1'], checkedAt: '2026-12-07T09:00:00.000Z' } });
    await expect(repository.findByClientId('k')).resolves.toBeNull();

    prisma.controlCheck.findMany.mockResolvedValue([stored]);
    await expect(repository.history('t')).resolves.toHaveLength(1);
    expect(prisma.controlCheck.findMany.mock.calls[0]![0].orderBy).toEqual([{ receivedAt: 'desc' }, { id: 'desc' }]);
  });

  it('finds the author’s control photos of the worksite and whether a check took them', async () => {
    prisma.storedFile.findMany.mockResolvedValue([
      { id: 'f1', controlPhoto: null },
      { id: 'f2', controlPhoto: { id: 'p' } },
    ]);
    await expect(repository.photoFiles(['f1', 'f2'], 'ws', 'me')).resolves.toEqual([
      { id: 'f1', taken: false },
      { id: 'f2', taken: true },
    ]);
    expect(prisma.storedFile.findMany.mock.calls[0]![0].where).toEqual({
      id: { in: ['f1', 'f2'] },
      worksiteId: 'ws',
      kind: 'control_photo',
      uploadedById: 'me',
      worksite: { deletedAt: null },
    });
  });

  it('records on the task’s company and worksite, and sets the progress — 100 accepted, 0 refused', async () => {
    await repository.create(newCheck);
    expect(tx.controlCheck.create.mock.calls[0]![0].data).toMatchObject({ organizationId: 'org-row', worksiteId: 'ws-row', photos: { create: [{ fileId: 'f1', position: 0 }] } });
    expect(tx.worksiteTask.update).toHaveBeenLastCalledWith({ where: { id: 't' }, data: { progress: 100 } });
    await repository.create({ ...newCheck, result: ControlResult.REFUSED });
    expect(tx.worksiteTask.update).toHaveBeenLastCalledWith({ where: { id: 't' }, data: { progress: 0 } });
  });

  it('leaves a progress that comes from the quantities', async () => {
    tx.worksiteTask.findUniqueOrThrow.mockResolvedValue({ organizationId: 'org', worksiteId: 'ws', _count: { contractItems: 1 } });
    await repository.create(newCheck);
    expect(tx.worksiteTask.update).not.toHaveBeenCalled();
  });

  it('turns a clash on a photo or on the key into its refusal, and passes on the rest', async () => {
    tx.controlCheck.create.mockRejectedValueOnce(clash(['file_id']));
    await expect(repository.create(newCheck)).rejects.toBeInstanceOf(ControlPhotoTakenException);
    tx.controlCheck.create.mockRejectedValueOnce(clash('uq_control_checks_organization_id_client_id'));
    await expect(repository.create(newCheck)).rejects.toBeInstanceOf(ControlClientIdTakenException);
    const other = clash(undefined);
    tx.controlCheck.create.mockRejectedValueOnce(other);
    await expect(repository.create(newCheck)).rejects.toBe(other);
    const down = new Error('down');
    tx.controlCheck.create.mockRejectedValueOnce(down);
    await expect(repository.create(newCheck)).rejects.toBe(down);
  });
});
