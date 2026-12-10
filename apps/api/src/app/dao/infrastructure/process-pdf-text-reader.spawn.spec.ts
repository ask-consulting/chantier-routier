import type * as ChildProcess from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { ProcessPdfTextReader } from './process-pdf-text-reader';

const spawned: Parameters<typeof ChildProcess.spawn>[] = [];
vi.mock('node:child_process', async (actual) => {
  const real = await actual<typeof ChildProcess>();
  return {
    ...real,
    spawn: (...args: Parameters<typeof real.spawn>) => {
      spawned.push(args);
      return real.spawn(...args);
    },
  };
});

describe('the process a PDF is read in', () => {
  it('gets no environment — no secret reaches it — and its memory bounded by the system before node starts', async () => {
    await new ProcessPdfTextReader().read(Buffer.from('not a PDF'));
    const [command, args, options] = spawned[0] as [string, string[], ChildProcess.SpawnOptions];
    expect(options.env).toEqual({});
    expect(command).toBe('/bin/sh');
    expect(args[1]).toMatch(/^ulimit -d "\$1" \|\| exit 70; .*exec "\$@"$/);
    expect(args[3]).toBe(String(224 * 1024));
    expect(args.slice(4, 6)).toEqual([process.execPath, '--max-old-space-size=128']);
  });
});
