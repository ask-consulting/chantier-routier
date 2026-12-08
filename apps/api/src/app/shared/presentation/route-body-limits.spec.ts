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
});
