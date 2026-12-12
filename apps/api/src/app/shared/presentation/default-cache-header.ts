import type { FastifyInstance } from 'fastify';

/**
 * Every answer says how long it may be kept: not at all, unless its route says
 * otherwise (`@Header('Cache-Control', …)`) — for what is the same for every
 * company only, listed in this file's test. A refusal never is, whatever its
 * route says: Nest sets a route's headers before its handler runs, so a
 * catalog's error would otherwise carry the catalog's hour.
 *
 * One answer escapes it, as every hook: the 400 Fastify gives itself to a URL it
 * cannot decode — the URL sent back, nothing of ours, and no cache keeps a 400
 * that names no duration.
 *
 * Registered before the routes are mounted (`init()`): a hook sees only the
 * routes added after it.
 */
export function defaultCacheHeader(fastify: FastifyInstance): void {
  fastify.addHook('onSend', async (_request, reply) => {
    if (reply.statusCode >= 400 || !reply.hasHeader('cache-control')) {
      reply.header('Cache-Control', 'no-store');
    }
  });
}
