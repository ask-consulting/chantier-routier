import { ForbiddenException, Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  grantAllows,
  HSE_ERRORS,
  HSE_LIMITS,
  type ICreateSafetyTalk,
  type ISafetyTalk,
  type ISafetyTalkCreated,
  type ISafetyTalkPage,
  Permission,
  saysSomething,
  siteToday,
  talkDateInRange,
} from '@chantia/shared';
import { ACCOUNT_NAMES, AccountNames } from '@shared/accounts/account-names.port';
import { HseRequestIdTakenException, SafetyTalkRefusedException } from '../domain/hse.exceptions';
import { decodeTalkCursor, encodeTalkCursor } from '../domain/safety-talk-cursor';
import { type NewSafetyTalk, SAFETY_TALK_PORT, SafetyTalkPort, SafetyTalkRow, sameTalk } from '../domain/safety-talk.port';
import { accountLabels, type HseCaller, reachOf } from './hse.handlers';

/** The one way a talk goes out: who attended under `timesheet:read` or `hse:read` only — their count otherwise. */
export async function safetyTalkViews(names: AccountNames, rows: readonly SafetyTalkRow[], caller: HseCaller, worksiteId: string): Promise<ISafetyTalk[]> {
  const named = await accountLabels(names, rows.map((row) => row.ledById));
  const people = [Permission.TIMESHEET_READ, Permission.HSE_READ].some((permission) => grantAllows(caller.grant, permission, worksiteId));
  return rows.map((row) => ({
    id: row.id,
    worksiteId: row.worksiteId,
    date: row.heldOn,
    topic: row.topicCode !== null ? { code: row.topicCode } : row.topicText !== null ? { text: row.topicText } : null,
    participants: people ? row.participants : null,
    participantCount: row.participants.length,
    notes: row.notes,
    ledByLabel: row.ledById === null ? null : (named.get(row.ledById) ?? null),
    createdAt: row.createdAt.toISOString(),
  }));
}

export class HoldSafetyTalkCommand {
  constructor(
    public readonly organizationId: string,
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
    public readonly data: ICreateSafetyTalk,
    public readonly now: Date = new Date(),
  ) {}
}

/**
 * Keeps a safety talk (docs/36 §3), in the reports' order: the right on this
 * worksite, the key before any rule, then what it must say, then the
 * participants and the sheet, under lock. The roll call is never written.
 */
@CommandHandler(HoldSafetyTalkCommand)
export class HoldSafetyTalkHandler implements ICommandHandler<HoldSafetyTalkCommand> {
  constructor(
    @Inject(SAFETY_TALK_PORT) private readonly talks: SafetyTalkPort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ organizationId, caller, worksiteId, data, now }: HoldSafetyTalkCommand): Promise<ISafetyTalkCreated> {
    if (caller.external) {
      throw new ForbiddenException(`Missing permission: ${Permission.HSE_REPORT}`);
    }
    const topic = data.topic as { code?: string | null; text?: string | null };
    const asked: NewSafetyTalk = {
      organizationId,
      worksiteId,
      requestId: data.requestId,
      heldOn: data.date,
      topicCode: (topic.code ?? null) as SafetyTalkRow['topicCode'],
      topicText: topic.text ?? null,
      notes: data.notes && saysSomething(data.notes) ? data.notes : null,
      ledById: caller.id,
      participants: data.participants,
      photoFileId: data.photoId ?? null,
    };
    const replay = await this.replayOf(asked, caller);
    if (replay) {
      return replay;
    }
    const problems: { field: string; code: string; params?: { max: number } }[] = [];
    if (!talkDateInRange(data.date, siteToday(now))) {
      problems.push({ field: 'date', code: HSE_ERRORS.talkDateOutOfRange, params: { max: HSE_LIMITS.talkDaysMax } });
    }
    // One of the two, exactly.
    if ((asked.topicCode === null) === (asked.topicText === null)) {
      problems.push({ field: 'topic', code: HSE_ERRORS.invalid });
    }
    if (new Set(data.participants).size !== data.participants.length) {
      problems.push({ field: 'participants', code: HSE_ERRORS.invalid });
    }
    if (problems.length > 0) {
      throw new SafetyTalkRefusedException(problems);
    }
    try {
      const row = await this.talks.create(asked);
      const [view] = await safetyTalkViews(this.names, [row], caller, worksiteId);
      return { ...view!, replayed: false };
    } catch (error) {
      // Sent twice at once: the other request took the key first, or the sheet
      // under lock before the key is asked — the same talk, given back.
      const clash = error instanceof HseRequestIdTakenException || error instanceof SafetyTalkRefusedException;
      const raced = clash ? await this.replayOf(asked, caller) : null;
      if (raced) {
        return raced;
      }
      throw error;
    }
  }

  private async replayOf(asked: NewSafetyTalk, caller: HseCaller): Promise<ISafetyTalkCreated | null> {
    const found = await this.talks.byRequestId(asked.requestId);
    if (!found) {
      return null;
    }
    if (found.ledById !== caller.id || found.worksiteId !== asked.worksiteId || !sameTalk(found, asked)) {
      throw new HseRequestIdTakenException();
    }
    const [view] = await safetyTalkViews(this.names, [found], caller, asked.worksiteId);
    return { ...view!, replayed: true };
  }
}

export class GetSafetyTalksQuery {
  constructor(
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
    public readonly cursor?: string,
    public readonly limit?: string,
  ) {}
}

/** `?limit` as sent: 1 to `talkPageMax`, written plainly. */
function limitOf(asked: string | undefined): number {
  if (asked === undefined) {
    return HSE_LIMITS.talkPageDefault;
  }
  const limit = /^[1-9]\d{0,2}$/.test(asked) ? Number(asked) : 0;
  if (limit < 1 || limit > HSE_LIMITS.talkPageMax) {
    throw new SafetyTalkRefusedException([{ field: 'limit', code: HSE_ERRORS.invalid }]);
  }
  return limit;
}

/** A page of the worksite's talks, newest first: all under `hse:read`, the ones the caller led under `hse:report`. */
@QueryHandler(GetSafetyTalksQuery)
export class GetSafetyTalksHandler implements IQueryHandler<GetSafetyTalksQuery> {
  constructor(
    @Inject(SAFETY_TALK_PORT) private readonly talks: SafetyTalkPort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ caller, worksiteId, cursor, limit }: GetSafetyTalksQuery): Promise<ISafetyTalkPage> {
    const reach = reachOf(caller, worksiteId);
    const take = limitOf(limit);
    const before = cursor === undefined ? null : decodeTalkCursor(cursor);
    if (cursor !== undefined && before === null) {
      throw new SafetyTalkRefusedException([{ field: 'cursor', code: HSE_ERRORS.invalid }]);
    }
    // One more than asked: whether something follows.
    const rows = await this.talks.page(worksiteId, { ...(reach === 'own' ? { ledById: caller.id } : {}), before, take: take + 1 });
    const page = rows.slice(0, take);
    const last = page.at(-1);
    return { items: await safetyTalkViews(this.names, page, caller, worksiteId), nextCursor: rows.length > take && last ? encodeTalkCursor(last) : null };
  }
}

export const SAFETY_TALK_HANDLERS = [HoldSafetyTalkHandler, GetSafetyTalksHandler];
