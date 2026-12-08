import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { DAO_IMPORT_ERRORS, DAO_IMPORT_LIMITS } from '@chantia/shared';

/** Uploads under way in the process, every company together: each holds a PDF of up to 22 MiB in memory. */
export const DAO_UPLOADS_AT_ONCE = 2;

/** How an upload is watched: cut, and its bytes received so far. */
export interface UploadLine {
  stop: () => void;
  received: () => number;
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
    private readonly limits: { idleMs: number; maxMs: number } = { idleMs: DAO_IMPORT_LIMITS.uploadIdleMs, maxMs: DAO_IMPORT_LIMITS.uploadMaxMs },
  ) {}

  /**
   * Fastify sets no time of its own: an upload is cut — `line.stop` — when no
   * byte came for `idleMs`, a body sent drop by drop, or past `maxMs` in all.
   * Its files then fail, and what was kept goes. The place is given back
   * then, even should the work never end: `cut` tells it to keep nothing more.
   */
  async alone<T>(organizationId: string, work: (cut: AbortSignal) => Promise<T>, line: UploadLine): Promise<T> {
    if (this.uploading.has(organizationId) || this.uploading.size >= DAO_UPLOADS_AT_ONCE) {
      const message = 'A tender file is being sent: try again in a moment';
      throw new HttpException(
        { message, errors: [{ field: 'files', code: DAO_IMPORT_ERRORS.busy, message }], error: 'Too Many Requests', statusCode: HttpStatus.TOO_MANY_REQUESTS },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.uploading.add(organizationId);
    let timer: NodeJS.Timeout | undefined;
    const cut = new AbortController();
    const late = new Promise<never>((_, reject) => {
      const started = Date.now();
      let [seen, seenAt] = [line.received(), started];
      timer = setInterval(() => {
        const [now, received] = [Date.now(), line.received()];
        [seen, seenAt] = received > seen ? [received, now] : [seen, seenAt];
        if (now - seenAt >= this.limits.idleMs || now - started >= this.limits.maxMs) {
          cut.abort();
          line.stop();
          reject(new Error('The upload stalled or took longer than it may'));
        }
      }, Math.min(1_000, this.limits.idleMs / 3));
    });
    try {
      return await Promise.race([work(cut.signal), late]);
    } finally {
      clearInterval(timer);
      this.uploading.delete(organizationId);
    }
  }
}
