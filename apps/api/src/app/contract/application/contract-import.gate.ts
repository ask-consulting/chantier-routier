import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

/**
 * Reads of a file that may start in a window: per account — a person checks
 * and fixes a file, not a script — and per company, all its accounts together.
 */
export const IMPORT_RATE = { limit: 10, companyLimit: 20, windowMs: 60_000 };

/**
 * How long a company turned away keeps its place in the line, counted from
 * its first refusal: coming back does not extend it, so no one holds the
 * head of the line for longer than this.
 */
export const IMPORT_TURN_MS = 10_000;

/** The most companies the line holds: past that, one turned away is not remembered. */
const LINE_MAX = 1_000;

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

/** Whether `error` is the gate's « a file is being read » refusal. */
export function isImportBusy(error: unknown): boolean {
  if (!(error instanceof HttpException) || error.getStatus() !== HttpStatus.TOO_MANY_REQUESTS) {
    return false;
  }
  const body = error.getResponse() as { errors?: { code?: string }[] };
  return body.errors?.[0]?.code === 'contractImport.errors.busy';
}

/**
 * What an import's reading may take of the server: one file read at a time
 * in the process — a second one is told to come back, not queued; only the
 * reading, never the writing that follows. Ten a minute per account, twenty
 * per company. The companies turned away wait in line, first come first
 * served: each keeps its first place for a while, and the next read is the
 * first one's. In memory: right for one instance, as the sign-in's limits are.
 */
@Injectable()
export class ContractImportGate {
  private reading = false;
  /** Companies turned away, oldest first, each once, with when it was. */
  private line: { organizationId: string; at: number }[] = [];
  private readonly recent = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  /**
   * Counts this request against the account and its company, before its
   * file is even received. Neither is counted when either is refused. Gives
   * back how to take the count back: for a request turned away as busy,
   * which read nothing.
   */
  admit(accountId: string, organizationId: string): () => void {
    const now = this.now();
    const since = now - IMPORT_RATE.windowMs;
    if (this.recent.size > 1_000) {
      for (const [key, times] of this.recent) {
        if (times.every((time) => time <= since)) {
          this.recent.delete(key);
        }
      }
    }
    const accountKey = `account:${accountId}`;
    const companyKey = `company:${organizationId}`;
    const account = this.within(accountKey, since);
    const company = this.within(companyKey, since);
    if (account.length >= IMPORT_RATE.limit || company.length >= IMPORT_RATE.companyLimit) {
      throw tooMany('tooMany', 'Too many imports: try again in a minute');
    }
    this.recent.set(accountKey, [...account, now]);
    this.recent.set(companyKey, [...company, now]);
    let given = false;
    return () => {
      if (!given) {
        given = true;
        this.takeBack(accountKey, now);
        this.takeBack(companyKey, now);
      }
    };
  }

  /**
   * Reads one file at a time: another read under way answers 429 at once,
   * and so does a company behind another one in line.
   */
  async alone<T>(organizationId: string, work: () => Promise<T>): Promise<T> {
    const now = this.now();
    this.line = this.line.filter((place) => place.at > now - IMPORT_TURN_MS);
    const first = this.line[0];
    if (this.reading || (first !== undefined && first.organizationId !== organizationId)) {
      if (this.line.length < LINE_MAX && !this.line.some((place) => place.organizationId === organizationId)) {
        this.line.push({ organizationId, at: now });
      }
      throw tooMany('busy', 'An import is being read: try again in a moment');
    }
    this.line = this.line.filter((place) => place.organizationId !== organizationId);
    this.reading = true;
    try {
      return await work();
    } finally {
      this.reading = false;
    }
  }

  private within(key: string, since: number): number[] {
    return (this.recent.get(key) ?? []).filter((time) => time > since);
  }

  private takeBack(key: string, at: number): void {
    const times = this.recent.get(key);
    const index = times?.indexOf(at) ?? -1;
    if (times && index >= 0) {
      times.splice(index, 1);
    }
  }
}
