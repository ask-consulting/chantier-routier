import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { ICompletionEvent, PROGRESS_REASON_MAX } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { namedAuthor } from '@shared/accounts/named-author';
import { digestOf } from '@shared/digest/request-digest';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { BoxRefusedException, DoneChangedException, DoneClientIdTakenException, NotDoneException, ReopenReasonException } from '../domain/completion.exceptions';
import { COMPLETION_PORT, CompletionClientIdClash, CompletionPort, KeyedDone, PercentageOutcome, TaskRefusal } from '../domain/completion.port';

/** A write's answer: the event, and whether it was there already (200) or is new (201). */
export interface Marked {
  event: ICompletionEvent;
  replayed: boolean;
}

export class MarkTaskDoneCommand {
  constructor(
    readonly organizationId: string,
    readonly taskId: string,
    readonly by: string,
    readonly clientId: string,
    readonly basedOn: string | null,
  ) {}
}

export class ReopenTaskCommand {
  constructor(
    readonly organizationId: string,
    readonly taskId: string,
    readonly by: string,
    readonly reason: string,
    readonly basedOn: string | null,
  ) {}
}

/**
 * A percentage entered by `PATCH …/progress` (provisional, docs/27, until
 * step 4): written through the box, under its lock — the planning keeps its
 * checks and its codes, and says the outcome.
 */
export class EnterTaskPercentageCommand {
  constructor(
    readonly taskId: string,
    readonly by: string,
    readonly progress: number,
    readonly previous?: number,
  ) {}
}

export class ListCompletionsQuery {
  constructor(
    readonly taskId: string,
    readonly external: boolean,
  ) {}
}

function refused(refusal: TaskRefusal, taskId: string): never {
  if (refusal === 'unknown') {
    throw new ResourceNotFoundException('WorksiteTask', taskId);
  }
  throw new BoxRefusedException(refusal);
}

/** The same mark sent again: same task, author and `basedOn`. Another under that key: refused. */
function replayOf(found: KeyedDone | null, taskId: string, by: string, digest: string): Marked | null {
  if (!found) {
    return null;
  }
  if (found.taskId !== taskId || found.authorId !== by || found.requestDigest !== digest) {
    throw new DoneClientIdTakenException();
  }
  return { event: found.event, replayed: true };
}

/**
 * Marks a task done (docs/27): the key is looked at first — a replay answers
 * the mark already written, whatever happened since; then the task's lock
 * decides, against the event the caller read.
 */
@CommandHandler(MarkTaskDoneCommand)
export class MarkTaskDoneHandler implements ICommandHandler<MarkTaskDoneCommand> {
  constructor(
    @Inject(COMPLETION_PORT) private readonly port: CompletionPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, taskId, by, clientId, basedOn }: MarkTaskDoneCommand): Promise<Marked> {
    const digest = digestOf({ taskId, basedOn });
    const replay = replayOf(await this.port.findByClientId(clientId), taskId, by, digest);
    if (replay) {
      return replay;
    }
    const author = await namedAuthor(this.accounts, by);
    let outcome;
    try {
      outcome = await this.port.markDone({ id: taskId, organizationId }, author, basedOn, { clientId, digest });
    } catch (error) {
      if (error instanceof CompletionClientIdClash) {
        // Written meanwhile under that key: the same mark, or another's.
        // Not found again (another company's key): taken, never a 500.
        const replay = replayOf(await this.port.findByClientId(clientId), taskId, by, digest);
        if (!replay) {
          throw new DoneClientIdTakenException();
        }
        return replay;
      }
      throw error;
    }
    if (typeof outcome === 'string') {
      return refused(outcome, taskId);
    }
    if (outcome.kind === 'changed') {
      throw new DoneChangedException({ byLabel: outcome.latest.byLabel ?? null, kind: outcome.latest.kind });
    }
    return { event: outcome.event, replayed: outcome.kind === 'already' };
  }
}

/** Reopens a task marked done, saying why (docs/27): online only, no key. */
@CommandHandler(ReopenTaskCommand)
export class ReopenTaskHandler implements ICommandHandler<ReopenTaskCommand> {
  constructor(
    @Inject(COMPLETION_PORT) private readonly port: CompletionPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, taskId, by, reason, basedOn }: ReopenTaskCommand): Promise<ICompletionEvent> {
    const why = reason.trim();
    if (why.length === 0 || why.length > PROGRESS_REASON_MAX) {
      throw new ReopenReasonException(why.length > 0);
    }
    const author = await namedAuthor(this.accounts, by);
    const outcome = await this.port.reopen({ id: taskId, organizationId }, author, basedOn, why);
    if (typeof outcome === 'string') {
      return refused(outcome, taskId);
    }
    if (outcome.kind === 'changed') {
      throw new DoneChangedException({ byLabel: outcome.latest.byLabel ?? null, kind: outcome.latest.kind });
    }
    if (outcome.kind === 'notDone') {
      throw new NotDoneException();
    }
    return outcome.event;
  }
}

/** A percentage at 100 marks the box as `done` does, by the caller: the same event, the same history. */
@CommandHandler(EnterTaskPercentageCommand)
export class EnterTaskPercentageHandler implements ICommandHandler<EnterTaskPercentageCommand> {
  constructor(
    @Inject(COMPLETION_PORT) private readonly port: CompletionPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ taskId, by, progress, previous }: EnterTaskPercentageCommand): Promise<PercentageOutcome> {
    return this.port.enterPercentage(taskId, await namedAuthor(this.accounts, by), progress, previous);
  }
}

/**
 * A task's history of the box, the most recent first: for whoever sees the
 * task. An outside party reads what happened and when; who, and why it was
 * reopened, are the company's to say (docs/27).
 */
@QueryHandler(ListCompletionsQuery)
export class ListCompletionsHandler implements IQueryHandler<ListCompletionsQuery> {
  constructor(@Inject(COMPLETION_PORT) private readonly port: CompletionPort) {}

  async execute({ taskId, external }: ListCompletionsQuery): Promise<ICompletionEvent[]> {
    const events = await this.port.list(taskId);
    return external ? events.map(({ id, kind, at }) => ({ id, kind, at })) : events;
  }
}

export const COMPLETION_HANDLERS = [MarkTaskDoneHandler, ReopenTaskHandler, EnterTaskPercentageHandler, ListCompletionsHandler];
