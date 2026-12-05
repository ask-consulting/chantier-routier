import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

/**
 * Reads of a file that may start in a window: per account — a person checks
 * and fixes a file, not a script — and per company, all its accounts together.
 */
export const IMPORT_RATE = { limit: 10, companyLimit: 20, windowMs: 60_000 };

/** How long a company turned away keeps its turn: the next read is not another company's again. */
export const IMPORT_TURN_MS = 10_000;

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
 * reading, never the writing that follows. Ten a minute per account, twenty
 * per company; and a company turned away while another read is served
 * before that other one reads again. In memory: right for one instance, as
 * the sign-in's limits are.
 */
@Injectable()
export class ContractImportGate {
  private reading = false;
  private lastReader: string | null = null;
  /** Companies turned away by a read under way, and when. */
  private readonly waiting = new Map<string, number>();
  private readonly recent = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Counts this request against the account and its company, before its
   * file is even received. Neither is counted when either is refused.
   */
  admit(accountId: string, organizationId: string): void {
    const now = this.now();
    const since = now - IMPORT_RATE.windowMs;
    if (this.recent.size > 1_000) {
      for (const [key, times] of this.recent) {
        if (times.every((time) => time <= since)) {
          this.recent.delete(key);
        }
      }
    }
    const account = this.within(`account:${accountId}`, since);
    const company = this.within(`company:${organizationId}`, since);
    if (account.length >= IMPORT_RATE.limit || company.length >= IMPORT_RATE.companyLimit) {
      throw tooMany('tooMany', 'Too many imports: try again in a minute');
    }
    this.recent.set(`account:${accountId}`, [...account, now]);
    this.recent.set(`company:${organizationId}`, [...company, now]);
  }

  /**
   * Reads one file at a time: another read under way answers 429 at once.
   * The company that read last waits its turn while another one, turned
   * away a moment ago, has not read since.
   */
  async alone<T>(organizationId: string, work: () => Promise<T>): Promise<T> {
    const now = this.now();
    for (const [company, at] of this.waiting) {
      if (at <= now - IMPORT_TURN_MS) {
        this.waiting.delete(company);
      }
    }
    const othersWaiting = [...this.waiting.keys()].some((company) => company !== organizationId);
    if (this.reading || (this.lastReader === organizationId && othersWaiting)) {
      if (!this.waiting.has(organizationId) && this.waiting.size < 1_000) {
        this.waiting.set(organizationId, now);
      }
      throw tooMany('busy', 'An import is being read: try again in a moment');
    }
    this.reading = true;
    this.lastReader = organizationId;
    this.waiting.delete(organizationId);
    try {
      return await work();
    } finally {
      this.reading = false;
    }
  }

  private within(key: string, since: number): number[] {
    return (this.recent.get(key) ?? []).filter((time) => time > since);
  }
}
