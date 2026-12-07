import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { CONSUMPTION_PERIOD_MAX_DAYS, IMaterialConsumption, IRecordConsumption, siteToday } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { namedAuthor } from '@shared/accounts/named-author';
import { addDays, isCalendarDay } from '../../journal/domain/journal-rules';
import {
  alreadyCancelled,
  clientIdTaken,
  consumptionDigest,
  invalidPeriod,
  KeyedConsumption,
  materialUnknown,
  notYours,
  taskHasChildren,
  usedOnInRange,
  usedOnOutOfRange,
  worksiteCompleted,
} from '../domain/consumption';
import { CONSUMPTION_PORT, ConsumptionClientIdClash, ConsumptionPort, LineRefusal, NewConsumption, TaskRefusal } from '../domain/consumption.port';

export class RecordConsumptionCommand {
  constructor(
    readonly organizationId: string,
    readonly worksiteId: string,
    readonly by: string,
    readonly data: IRecordConsumption,
  ) {}
}
export class CancelConsumptionCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly by: string,
  ) {}
}
export class ReplaceConsumptionCommand {
  constructor(
    readonly organizationId: string,
    readonly id: string,
    readonly by: string,
    readonly data: IRecordConsumption,
  ) {}
}
export class ListConsumptionsQuery {
  constructor(
    readonly worksiteId: string,
    readonly from: string,
    readonly to: string,
    readonly taskId?: string,
  ) {}
}

/** A write and whether it was one already: 200 then, 201 the first time. */
export interface WrittenConsumption {
  line: IMaterialConsumption;
  replayed: boolean;
}

const refused = (outcome: TaskRefusal | LineRefusal): never => {
  switch (outcome) {
    case 'unknown':
      throw notYours('taskId');
    case 'hasChildren':
      throw taskHasChildren();
    case 'completed':
      throw worksiteCompleted();
    case 'cancelled':
      throw alreadyCancelled();
  }
};

/**
 * The same request again under its key — same author, same body, the same
 * line replaced or none — is the line written then. Anything else under that
 * key is `clientIdTaken`. Looked at before anything else: a phone sending
 * again after a cut gets its answer even if the day has moved on since.
 */
function replayOf(found: KeyedConsumption | null, by: string, digest: string, replaces: string | null): WrittenConsumption | null {
  if (!found) {
    return null;
  }
  if (found.authorId !== by || found.requestDigest !== digest || found.replacesId !== replaces) {
    throw clientIdTaken();
  }
  return { line: found.line, replayed: true };
}

/** Writes once; a key taken between the look and the write is looked at again, as a replay or a clash. */
async function writeOnce(
  port: ConsumptionPort,
  data: IRecordConsumption,
  by: string,
  digest: string,
  replaces: string | null,
  write: () => Promise<TaskRefusal | LineRefusal | IMaterialConsumption>,
): Promise<WrittenConsumption> {
  try {
    const outcome = await write();
    return typeof outcome === 'string' ? refused(outcome) : { line: outcome, replayed: false };
  } catch (error) {
    if (error instanceof ConsumptionClientIdClash) {
      const replay = replayOf(await port.findByClientId(data.clientId), by, digest, replaces);
      if (replay) {
        return replay;
      }
    }
    throw error;
  }
}

/** What a new line needs checked before its write: its day, its material, its author. */
async function newLine(
  port: ConsumptionPort,
  accounts: AccountDirectory,
  organizationId: string,
  worksiteId: string,
  by: string,
  data: IRecordConsumption,
  digest: string,
): Promise<NewConsumption> {
  if (!usedOnInRange(data.usedOn, siteToday(new Date()))) {
    throw usedOnOutOfRange();
  }
  const material = await port.usableMaterial(data.materialId);
  if (!material) {
    throw materialUnknown();
  }
  return {
    organizationId,
    worksiteId,
    taskId: data.taskId,
    material,
    quantity: data.quantity,
    usedOn: data.usedOn,
    clientId: data.clientId,
    requestDigest: digest,
    author: await namedAuthor(accounts, by),
  };
}

/** What a task used of a material, on a day (docs/25): idempotent by its key. */
@CommandHandler(RecordConsumptionCommand)
export class RecordConsumptionHandler implements ICommandHandler<RecordConsumptionCommand> {
  constructor(
    @Inject(CONSUMPTION_PORT) private readonly port: ConsumptionPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, worksiteId, by, data }: RecordConsumptionCommand): Promise<WrittenConsumption> {
    const digest = consumptionDigest({ worksiteId, taskId: data.taskId, materialId: data.materialId, quantity: data.quantity, usedOn: data.usedOn });
    const replay = replayOf(await this.port.findByClientId(data.clientId), by, digest, null);
    if (replay) {
      return replay;
    }
    const line = await newLine(this.port, this.accounts, organizationId, worksiteId, by, data, digest);
    return writeOnce(this.port, data, by, digest, null, () => this.port.record(line));
  }
}

/** Never deleted: cancelled, who and when traced; out of the totals, still listed (docs/25 §5). */
@CommandHandler(CancelConsumptionCommand)
export class CancelConsumptionHandler implements ICommandHandler<CancelConsumptionCommand> {
  constructor(
    @Inject(CONSUMPTION_PORT) private readonly port: ConsumptionPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, id, by }: CancelConsumptionCommand): Promise<IMaterialConsumption> {
    const found = await this.port.findLine(id);
    if (!found) {
      throw notYours('id');
    }
    // Cancelled already first: the phone takes it as done, whatever the day.
    if (found.cancelled) {
      throw alreadyCancelled();
    }
    if (!usedOnInRange(found.usedOn, siteToday(new Date()))) {
      throw usedOnOutOfRange();
    }
    const outcome = await this.port.cancel(id, organizationId, await namedAuthor(this.accounts, by));
    if (outcome === 'unknown') {
      throw notYours('id');
    }
    return typeof outcome === 'string' ? refused(outcome) : outcome;
  }
}

/**
 * A correction: the old line cancelled and the new one written in one
 * transaction, linked (docs/25 §5). The key is the new line's; the new line
 * stays on the old one's worksite. Cancelled or replaced already is a refusal
 * here, unless it was by this very request.
 */
@CommandHandler(ReplaceConsumptionCommand)
export class ReplaceConsumptionHandler implements ICommandHandler<ReplaceConsumptionCommand> {
  constructor(
    @Inject(CONSUMPTION_PORT) private readonly port: ConsumptionPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, id, by, data }: ReplaceConsumptionCommand): Promise<WrittenConsumption> {
    const old = await this.port.findLine(id);
    if (!old) {
      throw notYours('id');
    }
    const digest = consumptionDigest({ worksiteId: old.worksiteId, taskId: data.taskId, materialId: data.materialId, quantity: data.quantity, usedOn: data.usedOn });
    const replay = replayOf(await this.port.findByClientId(data.clientId), by, digest, id);
    if (replay) {
      return replay;
    }
    if (old.cancelled) {
      throw alreadyCancelled();
    }
    if (!usedOnInRange(old.usedOn, siteToday(new Date()))) {
      throw usedOnOutOfRange();
    }
    const line = await newLine(this.port, this.accounts, organizationId, old.worksiteId, by, data, digest);
    return writeOnce(this.port, data, by, digest, id, () => this.port.replace(id, line));
  }
}

/** A worksite's lines over a period, one task's if named: cancelled ones too, marked. */
@QueryHandler(ListConsumptionsQuery)
export class ListConsumptionsHandler implements IQueryHandler<ListConsumptionsQuery> {
  constructor(@Inject(CONSUMPTION_PORT) private readonly port: ConsumptionPort) {}

  async execute({ worksiteId, from, to, taskId }: ListConsumptionsQuery): Promise<IMaterialConsumption[]> {
    if (!isCalendarDay(from) || !isCalendarDay(to) || from > to || addDays(from, CONSUMPTION_PERIOD_MAX_DAYS - 1) < to) {
      throw invalidPeriod();
    }
    return this.port.list(worksiteId, from, to, taskId);
  }
}

export const CONSUMPTION_HANDLERS = [RecordConsumptionHandler, CancelConsumptionHandler, ReplaceConsumptionHandler, ListConsumptionsHandler];
