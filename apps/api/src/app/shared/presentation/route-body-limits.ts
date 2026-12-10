import type { FastifyInstance, RouteOptions } from 'fastify';

/**
 * Routes whose body may pass Fastify's 1 MiB: their own limit, so that the
 * rule the domain says (`tooManyLines`…) answers before a 413 does.
 *
 * The planning proposed (docs/28): 2 000 tasks, labels of 200 Arabic
 * characters escaped `\uXXXX` (6 bytes each), a key and an item id of 36,
 * JSON around: about 1 340 bytes a task, 2.7 MB in all — 4 MiB leaves room.
 *
 * A tender's proposal corrected (docs/29): 2 000 lines, labels of 500 Arabic
 * characters escaped (3 000 bytes), a number, a unit, a source with its file
 * id, JSON around: about 3 300 bytes a line, 6.6 MB in all — 8 MiB.
 */
export const ROUTE_BODY_LIMITS: readonly { method: string; url: string; bytes: number }[] = [
  { method: 'POST', url: '/worksites/:worksiteId/plan/from-proposal', bytes: 4 * 1024 * 1024 },
  { method: 'PUT', url: '/dao-imports/:id/proposal', bytes: 8 * 1024 * 1024 },
];

/** Registered before the routes are mounted (`init()`): a hook sees only the routes added after it. */
export function routeBodyLimits(fastify: FastifyInstance): void {
  fastify.addHook('onRoute', (route: RouteOptions) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    const limit = ROUTE_BODY_LIMITS.find(({ method, url }) => url === route.url && methods.includes(method as never));
    if (limit) {
      route.bodyLimit = limit.bytes;
    }
  });
}
