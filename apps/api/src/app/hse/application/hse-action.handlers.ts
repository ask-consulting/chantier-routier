import { ForbiddenException, Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { grantAllowsEvery, type ICreateHseAction, type IHseEvent, type IHseEventCreated, type IHseOwner, Permission, siteToday } from '@chantia/shared';
import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { ACCOUNT_NAMES, AccountNames } from '@shared/accounts/account-names.port';
import { UNNAMED_AUTHOR } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { decideAdd, decideClose, decideDone, decideWithdraw } from '../domain/follow-up';
import { HSE_ACTION_PORT, HseActionPort, HseFollowUp } from '../domain/hse-action.port';
import { HseRequestIdTakenException } from '../domain/hse.exceptions';
import type { HseEventRow } from '../domain/hse.port';
import { HseCaller, hseEventViews, NOT_A_MANAGER } from './hse.handlers';

/** Both rights on this worksite — the guard's check, again here — and an outside party never. */
function manages(caller: HseCaller, worksiteId: string): void {
  if (caller.external || !grantAllowsEvery(caller.grant, [Permission.HSE_MANAGE, Permission.HSE_READ], worksiteId)) {
    throw new ForbiddenException(NOT_A_MANAGER);
  }
}

/** The company's own active accounts whose access covers the worksite, by name: who may take an action. */
async function ownersOn(actions: HseActionPort, accounts: AccountDirectory, worksiteId: string): Promise<IHseOwner[]> {
  const ids = await actions.accountsOn(worksiteId);
  const found = ids.length === 0 ? [] : await accounts.activeNames(ids, { staffOnly: true });
  return found.map(({ id, firstName, lastName }): IHseOwner => ({ id, label: `${firstName} ${lastName}`.trim() || UNNAMED_AUTHOR }));
}

/** On which report, by whom. */
abstract class FollowUpCommand {
  constructor(
    public readonly organizationId: string,
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
    public readonly eventId: string,
  ) {}
}

/** What the four writings share: the right, the decision under the report's lock, the report read again. */
abstract class FollowUpHandler {
  constructor(
    @Inject(HSE_ACTION_PORT) protected readonly actions: HseActionPort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  protected async follow({ organizationId, caller, worksiteId, eventId }: FollowUpCommand, decide: (event: HseEventRow) => HseFollowUp | null): Promise<{ view: IHseEvent; written: boolean }> {
    manages(caller, worksiteId);
    const done = await this.actions.follow({ organizationId, worksiteId, eventId, byId: caller.id }, decide);
    if (!done) {
      throw new ResourceNotFoundException('HseEvent', eventId);
    }
    const [view] = await hseEventViews(this.names, [done.event], 'all');
    return { view: view!, written: done.written };
  }
}

export class AddHseActionCommand extends FollowUpCommand {
  constructor(
    organizationId: string,
    caller: HseCaller,
    worksiteId: string,
    eventId: string,
    public readonly data: ICreateHseAction,
    public readonly now: Date = new Date(),
  ) {
    super(organizationId, caller, worksiteId, eventId);
  }
}

/** Adds an action to a report; sent again by the same person with the same words, the report as it is. */
@CommandHandler(AddHseActionCommand)
export class AddHseActionHandler extends FollowUpHandler implements ICommandHandler<AddHseActionCommand> {
  constructor(
    @Inject(HSE_ACTION_PORT) actions: HseActionPort,
    @Inject(ACCOUNT_NAMES) names: AccountNames,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {
    super(actions, names);
  }

  async execute(command: AddHseActionCommand): Promise<IHseEventCreated> {
    const { caller, worksiteId, data, now } = command;
    manages(caller, worksiteId);
    const ownerId = data.ownerId ?? null;
    const action = { requestId: data.requestId, text: data.text.trim(), dueOn: data.dueOn ?? null, ownerId };
    const usedOn = await this.actions.eventOfRequest(data.requestId);
    const ownerKnown = ownerId === null || (await ownersOn(this.actions, this.accounts, worksiteId)).some((owner) => owner.id === ownerId);
    const { view, written } = await this.follow(command, (event) => {
      // The key of another report's action: said before any rule of this one.
      if (usedOn !== null && usedOn !== event.id) {
        throw new HseRequestIdTakenException();
      }
      return decideAdd(event, action, caller.id, siteToday(now), ownerKnown);
    });
    return { ...view, replayed: !written };
  }
}

export class FinishHseActionCommand extends FollowUpCommand {
  constructor(
    organizationId: string,
    caller: HseCaller,
    worksiteId: string,
    eventId: string,
    public readonly actionId: string,
  ) {
    super(organizationId, caller, worksiteId, eventId);
  }
}

@CommandHandler(FinishHseActionCommand)
export class FinishHseActionHandler extends FollowUpHandler implements ICommandHandler<FinishHseActionCommand> {
  async execute(command: FinishHseActionCommand): Promise<IHseEvent> {
    return (await this.follow(command, (event) => decideDone(event, command.actionId, command.caller.id))).view;
  }
}

export class WithdrawHseActionCommand extends FollowUpCommand {
  constructor(
    organizationId: string,
    caller: HseCaller,
    worksiteId: string,
    eventId: string,
    public readonly actionId: string,
    public readonly reason: string,
  ) {
    super(organizationId, caller, worksiteId, eventId);
  }
}

@CommandHandler(WithdrawHseActionCommand)
export class WithdrawHseActionHandler extends FollowUpHandler implements ICommandHandler<WithdrawHseActionCommand> {
  async execute(command: WithdrawHseActionCommand): Promise<IHseEvent> {
    return (await this.follow(command, (event) => decideWithdraw(event, command.actionId, command.reason, command.caller.id))).view;
  }
}

export class CloseHseEventCommand extends FollowUpCommand {
  constructor(
    organizationId: string,
    caller: HseCaller,
    worksiteId: string,
    eventId: string,
    public readonly reason: string,
  ) {
    super(organizationId, caller, worksiteId, eventId);
  }
}

@CommandHandler(CloseHseEventCommand)
export class CloseHseEventHandler extends FollowUpHandler implements ICommandHandler<CloseHseEventCommand> {
  async execute(command: CloseHseEventCommand): Promise<IHseEvent> {
    return (await this.follow(command, (event) => decideClose(event, command.reason, command.caller.id))).view;
  }
}

export class GetHseOwnersQuery {
  constructor(
    public readonly caller: HseCaller,
    public readonly worksiteId: string,
  ) {}
}

/** Who may take an action of this worksite (docs/36 §2.3): id and name, nothing else. */
@QueryHandler(GetHseOwnersQuery)
export class GetHseOwnersHandler implements IQueryHandler<GetHseOwnersQuery> {
  constructor(
    @Inject(HSE_ACTION_PORT) private readonly actions: HseActionPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ caller, worksiteId }: GetHseOwnersQuery): Promise<IHseOwner[]> {
    manages(caller, worksiteId);
    return ownersOn(this.actions, this.accounts, worksiteId);
  }
}

export const HSE_ACTION_HANDLERS = [AddHseActionHandler, FinishHseActionHandler, WithdrawHseActionHandler, CloseHseEventHandler, GetHseOwnersHandler];
