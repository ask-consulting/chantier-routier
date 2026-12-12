import { BadRequestException } from '@nestjs/common';
import type { FastifyInstance } from 'fastify';

/** How many levels a JSON body may nest. The deepest the API reads, a plan of the company down to its subtasks, has 7; a tender's proposal, 6. */
export const MAX_JSON_DEPTH = 32;

/** Level by level, never by recursion: the deepest body costs no more stack than a flat one. */
export function deeperThan(body: unknown, max: number): boolean {
  let level: unknown[] = [body].filter(nests);
  for (let depth = 0; level.length > 0; depth += 1) {
    if (depth >= max) {
      return true;
    }
    level = level.flatMap((value) => Object.values(value as object).filter(nests));
  }
  return false;
}

const nests = (value: unknown): value is object => typeof value === 'object' && value !== null;

/** Registered before the routes are mounted: a body nested deeper is a 400, before the guards, the interceptors and the validation. */
export function jsonDepthLimit(fastify: FastifyInstance): void {
  fastify.addHook('preValidation', (request, _reply, done) => {
    if (deeperThan(request.body, MAX_JSON_DEPTH)) {
      done(new BadRequestException(`The body nests more than ${MAX_JSON_DEPTH} levels`));
      return;
    }
    done();
  });
}
