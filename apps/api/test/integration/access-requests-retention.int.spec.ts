import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { AccessRequestRepository } from '../../src/app/access-request/infrastructure/repositories/access-request.repository';
import { harness } from './harness';

/**
 * The access requests of the showcase, kept twelve months (docs/39 §3), on the
 * real database. The clock is set far back: the rows of other tests, made
 * today, are never in reach.
 */
describe('the access requests kept long enough', () => {
  const h = harness();
  const repository = new AccessRequestRepository(h.base as never);
  const made: string[] = [];

  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    await h.base.accessRequest.deleteMany({ where: { id: { in: made } } });
    await h.base.$disconnect();
  });

  async function request(createdAt: string) {
    const id = randomUUID();
    made.push(id);
    await h.base.accessRequest.create({ data: { id, company: 'Société', phone: '+216 71 000 000', kind: 'other', locale: 'fr', createdAt: new Date(createdAt) } });
    return id;
  }

  it('drops one a millisecond past twelve months, keeps one of twelve months to the millisecond and the later ones', async () => {
    const past = await request('2001-06-15T01:59:59.999Z');
    const onTheLine = await request('2001-06-15T02:00:00.000Z');
    const recent = await request('2002-06-14T10:00:00.000Z');

    vi.useFakeTimers({ now: new Date('2002-06-15T02:00:00.000Z'), toFake: ['Date'] });
    expect(await repository.deleteExpired()).toBe(1);
    vi.useRealTimers();

    const left = await h.base.accessRequest.findMany({ where: { id: { in: [past, onTheLine, recent] } }, select: { id: true } });
    expect(left.map((one) => one.id).sort()).toEqual([onTheLine, recent].sort());
  });
});
