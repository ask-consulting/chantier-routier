import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { DAO_IMPORT_ERRORS, DAO_IMPORT_LIMITS } from '@chantia/shared';

/** Uploads under way in the process, every company together: each holds a PDF of up to 22 MiB in memory. */
export const DAO_UPLOADS_AT_ONCE = 2;

/**
 * How an upload is watched: cut, and its bytes received so far — the
 * socket's count, which supposes HTTP/1.1 up to the container: to look at
 * again should HTTP/2 be turned on one day.
 */
export interface UploadLine {
  stop: () => void;
  received: () => number;
}

/** What the work is given: told when cut, and a way to say the server, not the body, is what it waits on. */
export interface UploadWatch {
  cut: AbortSignal;
  /** A store, a database: its time is the server's, never counted against the sender. */
  serverSide<T>(work: () => Promise<T>): Promise<T>;
}

export interface UploadLimits {
  /** Each stretch this long spent waiting on the body must bring `minBytes`, else the upload is cut. */
  idleMs: number;
  minBytes: number;
  /** The longest it may last in all. */
  maxMs: number;
}

/**
 * One upload at a time per company (its quota never counted twice), two in the
 * process. Another is told to come back, 429, its body unread. In memory, as
 * the import's gate.
 */
@Injectable()
export class DaoUploadGate {
  private readonly uploading = new Set<string>();

  constructor(
    private readonly limits: UploadLimits = {
      idleMs: DAO_IMPORT_LIMITS.uploadIdleMs,
      minBytes: DAO_IMPORT_LIMITS.uploadIdleMinBytes,
      maxMs: DAO_IMPORT_LIMITS.uploadMaxMs,
    },
  ) {}

  /**
   * Fastify sets no time of its own: an upload is cut — `line.stop` — when a
   * stretch of `idleMs` spent waiting on its body brought less than
   * `minBytes`, a body sent drop by drop, or past `maxMs` in all. Its files
   * then fail, and what was kept goes. The place is given back then, even
   * should the work never end: `cut` tells it to keep nothing more.
   */
  async alone<T>(organizationId: string, work: (watch: UploadWatch) => Promise<T>, line: UploadLine): Promise<T> {
    if (this.uploading.has(organizationId) || this.uploading.size >= DAO_UPLOADS_AT_ONCE) {
      const message = 'A tender file is being sent: try again in a moment';
      throw new HttpException(
        { message, errors: [{ field: 'files', code: DAO_IMPORT_ERRORS.busy, message }], error: 'Too Many Requests', statusCode: HttpStatus.TOO_MANY_REQUESTS },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.uploading.add(organizationId);
    const cut = new AbortController();
    // The server's own time, to the millisecond: what it spent since the last look, and since when it is at it.
    let [serving, served, servingSince] = [0, 0, 0];
    const watch: UploadWatch = {
      cut: cut.signal,
      serverSide: async (inner) => {
        if (serving === 0) {
          servingSince = Date.now();
        }
        serving += 1;
        try {
          return await inner();
        } finally {
          serving -= 1;
          if (serving === 0) {
            served += Date.now() - servingSince;
          }
        }
      },
    };
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      const started = Date.now();
      // The stretch under way: time spent waiting on the body, and the bytes it brought.
      let [last, lastAt, waited, brought] = [line.received(), started, 0, 0];
      timer = setInterval(() => {
        const [now, received] = [Date.now(), line.received()];
        const spent = served + (serving > 0 ? now - servingSince : 0);
        [served, servingSince] = [0, now];
        [waited, brought] = [waited + Math.max(0, now - lastAt - spent), brought + received - last];
        [last, lastAt] = [received, now];
        const stalled = waited >= this.limits.idleMs && brought < this.limits.minBytes;
        [waited, brought] = waited >= this.limits.idleMs ? [0, 0] : [waited, brought];
        if (stalled || now - started >= this.limits.maxMs) {
          cut.abort();
          line.stop();
          reject(new Error('The upload stalled or took longer than it may'));
        }
      }, Math.min(1_000, this.limits.idleMs / 3));
    });
    try {
      return await Promise.race([work(watch), late]);
    } finally {
      clearInterval(timer);
      this.uploading.delete(organizationId);
    }
  }
}
