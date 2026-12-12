import { createHmac, randomBytes } from 'node:crypto';
import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { SEND_ERRORS, SendErrorCode } from '@chantia/shared';

/** How the first arrival ended: written; refused, so nothing written; or nobody knows. */
export type SendOutcome = 'recorded' | 'refused' | 'unknown';

/** What an arrival may do: run — and say how it ended —, run with no mark (no room), or be told why not. */
export type Arrival = { run: true; settle: (outcome: SendOutcome) => void } | { run: false; code: SendErrorCode };

export interface SendLimits {
  /** How long a mark is kept once its request ended. */
  keptMs: number;
  /** How long a later arrival waits for the first. */
  waitMs: number;
  perAccount: number;
  total: number;
}

export const SEND_LIMITS: SendLimits = { keptMs: 120_000, waitMs: 15_000, perAccount: 50, total: 5_000 };

interface Mark {
  account: string;
  print: string;
  /** Null while it runs. */
  outcome: Exclude<SendOutcome, 'refused'> | null;
  endedAt: number;
  ended: Promise<void>;
}

const UNMARKED: Arrival = { run: true, settle: () => undefined };

/**
 * Which requests have arrived lately (docs/06 §8 quater) — marks only: never
 * an answer, a name or a content. In this process's memory: a restart, or a
 * second instance, knows nothing of them.
 *
 * Full, a request runs with no mark: a first sending is never refused.
 */
@Injectable()
export class SendMarks implements OnModuleDestroy {
  private readonly secret = randomBytes(32);
  private readonly marks = new Map<string, Mark>();
  private readonly held = new Map<string, number>();
  private readonly sweeping: NodeJS.Timeout;

  constructor(private readonly limits: SendLimits = SEND_LIMITS) {
    this.sweeping = setInterval(() => this.sweep(), limits.keptMs / 4);
    this.sweeping.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.sweeping);
  }

  get size(): number {
    return this.marks.size;
  }

  async arrive(account: string, sendId: string, content: string): Promise<Arrival> {
    const key = `${account} ${sendId}`;
    const print = createHmac('sha256', this.secret).update(content).digest('base64');
    const deadline = Date.now() + this.limits.waitMs;
    for (;;) {
      const first = this.live(key);
      if (!first) {
        // No wait since `live` read: two arrivals never both find the place free.
        return this.mark(key, account, print);
      }
      if (first.print !== print) {
        return { run: false, code: SEND_ERRORS.keyReused };
      }
      if (first.outcome) {
        return { run: false, code: first.outcome === 'recorded' ? SEND_ERRORS.alreadyRecorded : SEND_ERRORS.maybeRecorded };
      }
      if (!(await endsBefore(first.ended, deadline))) {
        return { run: false, code: SEND_ERRORS.maybeRecorded };
      }
      // Refused, its mark is gone: the first of those who waited takes the place, the others wait for it.
    }
  }

  private mark(key: string, account: string, print: string): Arrival {
    const held = this.held.get(account) ?? 0;
    if (held >= this.limits.perAccount || this.marks.size >= this.limits.total) {
      return UNMARKED;
    }
    let end: () => void = () => undefined;
    const mark: Mark = { account, print, outcome: null, endedAt: 0, ended: new Promise((resolve) => (end = resolve)) };
    this.marks.set(key, mark);
    this.held.set(account, held + 1);
    return {
      run: true,
      settle: (outcome) => {
        if (outcome === 'refused') {
          this.forget(key, mark);
        } else {
          mark.outcome = outcome;
          mark.endedAt = Date.now();
        }
        end();
      },
    };
  }

  private live(key: string): Mark | undefined {
    const mark = this.marks.get(key);
    if (mark && this.over(mark)) {
      this.forget(key, mark);
      return undefined;
    }
    return mark;
  }

  /** One still running is never over, however long it takes. */
  private over(mark: Mark): boolean {
    return mark.outcome !== null && Date.now() - mark.endedAt >= this.limits.keptMs;
  }

  private sweep(): void {
    for (const [key, mark] of this.marks) {
      if (this.over(mark)) {
        this.forget(key, mark);
      }
    }
  }

  private forget(key: string, mark: Mark): void {
    this.marks.delete(key);
    const left = (this.held.get(mark.account) ?? 1) - 1;
    if (left > 0) {
      this.held.set(mark.account, left);
    } else {
      this.held.delete(mark.account);
    }
  }
}

/** Whether it ended in time; the timer never outlives the wait. */
async function endsBefore(ended: Promise<void>, deadline: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), Math.max(0, deadline - Date.now()));
  });
  try {
    return await Promise.race([ended.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}
