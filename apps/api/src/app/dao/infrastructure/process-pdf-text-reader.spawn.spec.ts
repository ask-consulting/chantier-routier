import type * as ChildProcess from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { ProcessPdfTextReader } from './process-pdf-text-reader';

const spawned: { args: Parameters<typeof ChildProcess.spawn>; child: ChildProcess.ChildProcess }[] = [];
vi.mock('node:child_process', async (actual) => {
  const real = await actual<typeof ChildProcess>();
  return {
    ...real,
    spawn: (...args: Parameters<typeof real.spawn>) => {
      const child = real.spawn(...args);
      spawned.push({ args, child });
      return child;
    },
  };
});

/**
 * What the kernel says of the process once the shell became node — before it
 * answers. Node is the program run (`cmdline`'s first word), never a flag
 * seen: the shell's own arguments carry `--max-old-space-size` before its
 * `exec`, while its `oom_score_adj` is still the parent's.
 */
async function seenOnceNode(pid: number): Promise<{ oom: string; limits: string }> {
  for (let tries = 0; tries < 2000; tries += 1) {
    const command = (await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '')).split('\0');
    if (command[0] === process.execPath) {
      return { oom: (await readFile(`/proc/${pid}/oom_score_adj`, 'utf8')).trim(), limits: await readFile(`/proc/${pid}/limits`, 'utf8') };
    }
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error('The process never became node');
}

describe('the process a PDF is read in', () => {
  it('gets no environment, its memory and CPU time bounded and no core file, and is the first the kernel kills', async () => {
    const reading = new ProcessPdfTextReader().read(Buffer.from('not a PDF'));
    const { args, child } = spawned[0]!;
    const seen = await seenOnceNode(child.pid!);
    await reading;
    const [command, argv, options] = args as [string, string[], ChildProcess.SpawnOptions];
    expect(options.env).toEqual({});
    expect(command).toBe('/bin/sh');
    expect(argv.slice(4, 6)).toEqual([process.execPath, '--max-old-space-size=128']);
    expect(seen.oom).toBe('1000');
    expect(seen.limits).toMatch(new RegExp(`Max data size\\s+${224 * 1024 * 1024}\\s+${224 * 1024 * 1024}\\s+bytes`));
    expect(seen.limits).toMatch(/Max cpu time\s+90\s+90\s+seconds/);
    expect(seen.limits).toMatch(/Max core file size\s+0\s+0\s+bytes/);
  });
});
