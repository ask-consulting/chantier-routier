import { spawn } from 'node:child_process';

/**
 * Set by the system in the shell that becomes node: the memory the child may
 * map — what a stream it inflates takes is counted, not only the JS heap — its
 * CPU time, should it outlive the API, and no core file. It is the first the
 * kernel kills should memory run short. A limit that cannot be set ends the
 * run: it never goes unbounded.
 */
const BOUNDED = 'ulimit -d "$1" && ulimit -t 90 && ulimit -c 0 || exit 70; { echo 1000 > /proc/self/oom_score_adj; } 2>/dev/null; shift; exec "$@"';

export interface BoundedRun {
  /** Past it, the child is killed. */
  maxMs: number;
  /** Its JS heap. */
  heapMb: number;
  /** All the memory it may map (`ulimit -d`). */
  memoryMb: number;
  /** Its answer, at most: past it, the child is killed. */
  answerMaxBytes: number;
}

/**
 * Runs `script` — plain CommonJS, by `node -e`, `args` after it — in a process
 * of its own: no environment, so no secret reaches it; `input` on its stdin;
 * its memory and time bounded by the system, killed past `maxMs` or when
 * `stop` aborts. A file made to never end, or to fill the memory, ends that
 * process — never the API, which serves everyone on 512 MB.
 *
 * Resolves its stdout when it exited 0, null on any other end. Rejects only
 * with `stop`'s reason.
 */
export function runBounded(script: string, args: string[], input: Buffer, run: BoundedRun, stop?: AbortSignal): Promise<Buffer | null> {
  if (stop?.aborted) {
    return Promise.reject(stop.reason as Error);
  }
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/sh', ['-c', BOUNDED, 'sh', String(run.memoryMb * 1024), process.execPath, `--max-old-space-size=${run.heapMb}`, '-e', script, ...args], {
      env: {},
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const out: Buffer[] = [];
    let size = 0;
    let settled = false;
    const end = () => {
      settled = true;
      clearTimeout(timer);
      stop?.removeEventListener('abort', stopped);
      child.kill('SIGKILL');
    };
    const settle = (answer: Buffer | null) => {
      if (!settled) {
        end();
        resolve(answer);
      }
    };
    const stopped = () => {
      if (!settled) {
        end();
        reject(stop!.reason as Error);
      }
    };
    stop?.addEventListener('abort', stopped, { once: true });
    const timer = setTimeout(() => settle(null), run.maxMs);
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > run.answerMaxBytes) {
        settle(null);
        return;
      }
      out.push(chunk);
    });
    child.once('error', () => settle(null));
    child.once('close', (code) => settle(code === 0 ? Buffer.concat(out) : null));
    // A child gone early closes its stdin: not an error of the API.
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}
