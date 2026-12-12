import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { RUN_ONCE_KEY } from './run-once.interceptor';

const SRC = join(__dirname, '../../..');

/** Every route of the API marked `@RunOnce()`, read from the controllers themselves. */
async function marked(): Promise<{ route: string; open: boolean }[]> {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.controller.ts'));
  expect(files.length).toBeGreaterThan(30);
  const found: { route: string; open: boolean }[] = [];
  for (const file of files) {
    for (const controller of Object.values((await import(join(SRC, file))) as Record<string, unknown>)) {
      if (typeof controller !== 'function' || Reflect.getMetadata(PATH_METADATA, controller) === undefined) {
        continue;
      }
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = Object.getOwnPropertyDescriptor(controller.prototype, name)?.value as object | undefined;
        if (typeof handler !== 'function' || !Reflect.getMetadata(RUN_ONCE_KEY, handler)) {
          continue;
        }
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number];
        const path = [PATH_METADATA].flatMap((key) => [Reflect.getMetadata(key, controller) as string, Reflect.getMetadata(key, handler) as string]);
        found.push({
          route: `${method} /${path.filter((part) => part !== '/').join('/')}`,
          open: Boolean(Reflect.getMetadata(IS_PUBLIC_KEY, handler) ?? Reflect.getMetadata(IS_PUBLIC_KEY, controller)),
        });
      }
    }
  }
  return found;
}

describe('the routes that run once', () => {
  it('are the creations with neither a key of their own nor a unique name — no other, and none open to anyone', async () => {
    const routes = await marked();
    expect(routes.map(({ route }) => route).sort()).toEqual([
      'POST /clients',
      'POST /equipment',
      'POST /organization-plans',
      'POST /suppliers',
      'POST /workers',
      'POST /worksites/:worksiteId/plan/tasks',
    ]);
    expect(routes.filter(({ open }) => open)).toEqual([]);
  }, 60_000);
});
