import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { routeBodyLimits } from './route-body-limits';

describe('a route’s own body limit', () => {
  it('lets the planning proposed take more than 1 MiB, and leaves every other route at the default', async () => {
    const fastify = Fastify();
    routeBodyLimits(fastify);
    fastify.post('/worksites/:worksiteId/plan/from-proposal', async (request) => ({ bytes: JSON.stringify(request.body).length }));
    fastify.post('/worksites/:worksiteId/plan/tasks', async () => ({}));
    const body = JSON.stringify({ text: 'x'.repeat(2 * 1024 * 1024) });
    const big = await fastify.inject({ method: 'POST', url: '/worksites/w/plan/from-proposal', payload: body, headers: { 'content-type': 'application/json' } });
    expect(big.statusCode).toBe(200);
    const elsewhere = await fastify.inject({ method: 'POST', url: '/worksites/w/plan/tasks', payload: body, headers: { 'content-type': 'application/json' } });
    expect(elsewhere.statusCode).toBe(413);
    await fastify.close();
  });

  it('lets a tender’s proposal corrected take 6 MiB, and no more than 8', async () => {
    const fastify = Fastify();
    routeBodyLimits(fastify);
    fastify.put('/dao-imports/:id/proposal', async () => ({}));
    const sized = (mib: number) => JSON.stringify({ text: 'x'.repeat(mib * 1024 * 1024) });
    const put = (payload: string) => fastify.inject({ method: 'PUT', url: '/dao-imports/d/proposal', payload, headers: { 'content-type': 'application/json' } });
    expect((await put(sized(6))).statusCode).toBe(200);
    expect((await put(sized(8))).statusCode).toBe(413);
    await fastify.close();
  });
});
