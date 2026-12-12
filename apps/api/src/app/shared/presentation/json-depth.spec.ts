import { BadRequestException, Body, CallHandler, CanActivate, Controller, ExecutionContext, Module, NestInterceptor, Post, UnauthorizedException, UseGuards } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UpdateOrganizationPlanDto } from '@src/app/plan-library/presentation/dto/organization-plan.dto';
import { isReportable, ReportingExceptionFilter } from '../error-tracking';
import { deeperThan, jsonDepthLimit, MAX_JSON_DEPTH } from './json-depth';
import { validationPipe } from './validation-pipe';

const arrays = (levels: number) => `${'['.repeat(levels)}${']'.repeat(levels)}`;
const objects = (levels: number) => `${'{"a":'.repeat(levels)}1${'}'.repeat(levels)}`;

class NameDto {
  @IsString()
  name!: string;
}

class SignedIn implements CanActivate {
  canActivate(): boolean {
    throw new UnauthorizedException();
  }
}

/** Reads the whole body before the validation, as an interceptor may. */
class ReadsFirst implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    JSON.stringify(context.switchToHttp().getRequest<{ body: unknown }>().body);
    return next.handle();
  }
}

describe('how deep a JSON body may nest', () => {
  it.each([
    ['nothing', undefined, 0],
    ['null', null, 0],
    ['a word', 'x', 0],
    ['a flat object', { a: 1, b: null }, 1],
    ['an object of lists', { a: 1, b: [1, 2] }, 2],
    ['its deepest branch, wherever it is', [1, [], { a: [{}] }], 4],
  ])('counts %s', (_what, body, depth) => {
    expect([deeperThan(body, depth), deeperThan(body, depth - 1)]).toEqual([false, depth > 0]);
  });

  describe('through HTTP', () => {
    let app: NestFastifyApplication;
    beforeAll(async () => {
      @Controller('names')
      class NamesController {
        @Post()
        create(@Body() { name }: NameDto): string {
          return name;
        }

        @Post('any')
        any(@Body() body: unknown): string {
          return typeof body;
        }

        @Post('plan')
        plan(@Body() { nodes }: UpdateOrganizationPlanDto): number {
          return nodes!.length;
        }

        @Post('mine')
        @UseGuards(SignedIn)
        mine(@Body() { name }: NameDto): string {
          return name;
        }
      }
      @Module({ controllers: [NamesController] })
      class NamesModule {}
      const moduleRef = await Test.createTestingModule({ imports: [NamesModule] }).compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter(), { logger: false });
      // In main.ts's order.
      jsonDepthLimit(app.getHttpAdapter().getInstance());
      app.useGlobalPipes(validationPipe());
      app.useGlobalInterceptors(new ReadsFirst());
      app.useGlobalFilters(new ReportingExceptionFilter(app.getHttpAdapter()));
      await app.init();
    });
    afterAll(() => app.close());
    const post = (url: string, payload: string) => app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload });

    it.each([arrays, objects])('reads a body at the limit, refuses one a level deeper', async (nested) => {
      expect((await post('/names/any', nested(MAX_JSON_DEPTH))).statusCode).toBe(201);
      const refused = await post('/names/any', nested(MAX_JSON_DEPTH + 1));
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ statusCode: 400, error: 'Bad Request', message: 'The body nests more than 32 levels' });
    });

    it.each(['/names', '/names/mine'])('refuses it before the guards and the validation, whatever the field: %s', async (url) => {
      for (const levels of [MAX_JSON_DEPTH, 3_000, 100_000]) {
        for (const field of ['name', 'unknown']) {
          for (const nested of [arrays, objects]) {
            const refused = await post(url, `{"${field}":${nested(levels)}}`);
            expect(refused.statusCode).toBe(400);
            expect((refused.json() as { message: string }).message).toBe('The body nests more than 32 levels');
          }
        }
      }
    });

    it('reads the deepest body of the contracts: a plan down to its subtasks', async () => {
      const line = { label: 'Voirie' };
      const deepest = { nodes: [{ ...line, children: [{ ...line, children: [line] }] }] };
      expect(deeperThan(deepest, 7)).toBe(false);
      expect(deeperThan(deepest, 6)).toBe(true);
      const read = await post('/names/plan', JSON.stringify(deepest));
      expect([read.statusCode, read.body]).toEqual([201, '1']);
    });

    it('is the caller’s mistake: not reported as an error of ours', () => {
      expect(isReportable(new BadRequestException())).toBe(false);
    });

    it('leaves the rest as it was: a name read, a wrong one refused by its field', async () => {
      expect((await post('/names', '{"name":"Béton"}')).body).toBe('Béton');
      expect((await post('/names', '{"name":7}')).json()).toMatchObject({ statusCode: 400, errors: [{ field: 'name' }] });
    });
  });

  it('is set in main.ts before the routes are mounted', () => {
    const main = readFileSync(join(__dirname, '../../../main.ts'), 'utf-8');
    const at = main.indexOf('jsonDepthLimit(');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(main.indexOf('await app.listen('));
  });
});
