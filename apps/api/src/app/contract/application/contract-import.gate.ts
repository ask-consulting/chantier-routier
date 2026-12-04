import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

/** Reads of a file an account may start in a window: a person checks and fixes a file, not a script. */
export const IMPORT_RATE = { limit: 10, windowMs: 60_000 };

/** Shaped as a domain error is, so the front reads `errors[].code` the same way. */
const tooMany = (code: 'busy' | 'tooMany', message: string) =>
  new HttpException(
    {
      message,
      errors: [{ field: 'file', code: `contractImport.errors.${code}`, message }],
      error: 'Too Many Requests',
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );

/**
 * What an import's reading may take of the server: one file read at a time
 * in the process — a second one is told to come back, not queued; only the
 * reading, never the writing that follows — and ten a minute per account. In memory: right for one instance, as the sign-in's
 * limits are.
 */
@Injectable()
export class ContractImportGate {
  private reading = false;
  private readonly recent = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Counts this request against the account, before its file is even received. */
  admit(accountId: string): void {
    const now = this.now();
    const since = now - IMPORT_RATE.windowMs;
    if (this.recent.size > 1_000) {
      for (const [account, times] of this.recent) {
        if (times.every((time) => time <= since)) {
          this.recent.delete(account);
        }
      }
    }
    const times = (this.recent.get(accountId) ?? []).filter((time) => time > since);
    if (times.length >= IMPORT_RATE.limit) {
      this.recent.set(accountId, times);
      throw tooMany('tooMany', 'Too many imports: try again in a minute');
    }
    times.push(now);
    this.recent.set(accountId, times);
  }

  /** Reads one file at a time: another read under way answers 429 at once. */
  async alone<T>(work: () => Promise<T>): Promise<T> {
    if (this.reading) {
      throw tooMany('busy', 'An import is being read: try again in a moment');
    }
    this.reading = true;
    try {
      return await work();
    } finally {
      this.reading = false;
    }
  }
}
