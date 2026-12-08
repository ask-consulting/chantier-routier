import { ACCOUNT_DIRECTORY, AccountDirectory } from '@shared/accounts/account-directory.port';
import { namedAuthor } from '@shared/accounts/named-author';
import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IContractItem, IContractSection, ILinearView, IQuantityCorrection, IQuantityEntry, ITaskContractItem } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { assertDistinctShares, assertShareStretches, tidyItem, tidyNewItem } from '../domain/contract-item';
import {
  ContractItemInUseException,
  InvalidContractItemException,
  ContractItemInStatementException,
  ContractItemMeasuredException,
  QuantityClientIdTakenException,
  WorksiteCompletedException,
  PriceWithoutBudgetException,
  TaskNotLeafException,
  TaskOwnMeasureRefusedException,
  UnknownContractItemException,
} from '../domain/contract.exceptions';
import { CONTRACT_PORT, ContractPort } from '../domain/contract.port';
import { quantityCorrection, quantityDigest, quantityEntry } from '../domain/quantity-entry';
import {
  CorrectQuantityCommand,
  CreateContractItemCommand,
  DeleteContractItemCommand,
  GetContractItemsQuery,
  GetContractSectionsQuery,
  GetLinearViewQuery,
  GetQuantitiesQuery,
  GetQuantityCorrectionsQuery,
  GetTaskContractItemsQuery,
  RecordQuantityCommand,
  SetTaskOwnMeasureCommand,
  SetTaskContractItemsCommand,
  UpdateContractItemCommand,
} from './contract.messages';

/**
 * The schedule without its money: what a foreman sees — what to build and how
 * much — never what it is paid. Prices stay behind `budget:read`.
 */
export function itemWithoutPrices(item: IContractItem): IContractItem {
  const { unitPrice: _price, contractValue: _value, ...rest } = item;
  return rest;
}

export function shareWithoutPrices(share: ITaskContractItem): ITaskContractItem {
  const { unitPrice: _price, plannedValue: _value, ...rest } = share;
  return rest;
}

const item = (value: IContractItem, withPrices: boolean) => (withPrices ? value : itemWithoutPrices(value));
const shares = (values: ITaskContractItem[], withPrices: boolean) =>
  withPrices ? values : values.map(shareWithoutPrices);

@QueryHandler(GetContractItemsQuery)
export class GetContractItemsHandler implements IQueryHandler<GetContractItemsQuery> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  async execute({ worksiteId, withPrices }: GetContractItemsQuery): Promise<IContractItem[]> {
    return (await this.contract.listItems(worksiteId)).map((value) => item(value, withPrices));
  }
}

/** The chapters of the schedule (docs/28): no price, as `contract:read` sees it. */
@QueryHandler(GetContractSectionsQuery)
export class GetContractSectionsHandler implements IQueryHandler<GetContractSectionsQuery> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  execute({ worksiteId }: GetContractSectionsQuery): Promise<IContractSection[]> {
    return this.contract.listSections(worksiteId);
  }
}

@CommandHandler(CreateContractItemCommand)
export class CreateContractItemHandler implements ICommandHandler<CreateContractItemCommand> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  async execute({ organizationId, worksiteId, data, withPrices }: CreateContractItemCommand): Promise<IContractItem> {
    // Only whoever may see prices writes one. Without, the item waits at 0 —
    // a price still to enter — for someone who may.
    if (data.unitPrice !== undefined && !withPrices) {
      throw new PriceWithoutBudgetException();
    }
    // Within the schedule's bounds, any value adds up to the millime.
    const priced = { ...data, unitPrice: data.unitPrice ?? 0 };
    return item(await this.contract.createItem(organizationId, worksiteId, tidyNewItem(priced)), withPrices);
  }
}

@CommandHandler(UpdateContractItemCommand)
export class UpdateContractItemHandler implements ICommandHandler<UpdateContractItemCommand> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  async execute({ organizationId, id, data, withPrices }: UpdateContractItemCommand): Promise<IContractItem> {
    const existing = await this.contract.findItem(id);
    if (!existing) {
      throw new ResourceNotFoundException('ContractItem', id);
    }
    const prices = withPrices(existing.worksiteId);
    // Money is changed only by whoever may see it — refused, not ignored.
    if (data.unitPrice !== undefined && !prices) {
      throw new PriceWithoutBudgetException();
    }
    // Within the schedule's bounds, any value adds up to the millime.
    // The past does not move: once measured, the price and the contract's
    // quantity change through an amendment. The words stay editable.
    const frozen = data.unitPrice !== undefined || data.contractQuantity !== undefined;
    const updated = await this.contract.updateItem(organizationId, id, tidyItem(data), frozen);
    if (!updated) {
      throw new ContractItemMeasuredException();
    }
    return item(updated, prices);
  }
}

@CommandHandler(DeleteContractItemCommand)
export class DeleteContractItemHandler implements ICommandHandler<DeleteContractItemCommand> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  async execute({ id }: DeleteContractItemCommand): Promise<void> {
    const outcome = await this.contract.deleteItem(id);
    if (outcome === 'missing') {
      throw new ResourceNotFoundException('ContractItem', id);
    }
    if (outcome === 'linked') {
      throw new ContractItemInUseException();
    }
    if (outcome === 'inStatement') {
      throw new ContractItemInStatementException();
    }
  }
}

@QueryHandler(GetTaskContractItemsQuery)
export class GetTaskContractItemsHandler implements IQueryHandler<GetTaskContractItemsQuery> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  async execute({ taskId, withPrices }: GetTaskContractItemsQuery): Promise<ITaskContractItem[]> {
    const task = await this.contract.findTask(taskId);
    if (!task) {
      throw new ResourceNotFoundException('WorksiteTask', taskId);
    }
    return shares(await this.contract.taskShares(taskId), withPrices(task.worksiteId));
  }
}

/** Every item the task covers, replacing what it covered: the form sends the whole list. */
@CommandHandler(SetTaskContractItemsCommand)
export class SetTaskContractItemsHandler implements ICommandHandler<SetTaskContractItemsCommand> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  async execute({ organizationId, taskId, data, withPrices }: SetTaskContractItemsCommand): Promise<ITaskContractItem[]> {
    const task = await this.contract.findTask(taskId);
    if (!task) {
      throw new ResourceNotFoundException('WorksiteTask', taskId);
    }
    if (!task.isLeaf) {
      throw new TaskNotLeafException();
    }
    const ids = data.items.map((share) => share.contractItemId);
    assertDistinctShares(ids);
    assertShareStretches(data.items);
    const known = await this.contract.currentItemIds(task.worksiteId, ids);
    ids.forEach((id, index) => {
      if (!known.has(id)) {
        throw new UnknownContractItemException(index);
      }
    });
    return shares(await this.contract.replaceShares(organizationId, taskId, data.items), withPrices(task.worksiteId));
  }
}

/**
 * A task's own quantity (docs/27), for a task with no item of the schedule:
 * given or changed under the task's lock, then read back as its share.
 */
@CommandHandler(SetTaskOwnMeasureCommand)
export class SetTaskOwnMeasureHandler implements ICommandHandler<SetTaskOwnMeasureCommand> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  async execute({ organizationId, taskId, data, mode, withPrices }: SetTaskOwnMeasureCommand): Promise<ITaskContractItem> {
    if (mode === 'update' && data.unit === undefined && data.plannedQuantity === undefined) {
      throw new InvalidContractItemException('plannedQuantity');
    }
    const outcome = await this.contract.setOwnMeasure(organizationId, taskId, data, mode);
    switch (outcome) {
      case 'unknown':
        throw new ResourceNotFoundException('WorksiteTask', taskId);
      case 'none':
        throw new ResourceNotFoundException('TaskOwnMeasure', taskId);
      case 'completed':
        throw new WorksiteCompletedException('plannedQuantity');
      case 'measured':
        throw new ContractItemMeasuredException('unit');
      case 'mixed':
      case 'done':
      case 'control':
      case 'children':
        throw new TaskOwnMeasureRefusedException(outcome);
    }
    const [own] = (await this.contract.taskShares(taskId)).filter((share) => share.ownMeasure);
    const task = await this.contract.findTask(taskId);
    if (!own || !task) {
      throw new ResourceNotFoundException('WorksiteTask', taskId);
    }
    return shares([own], withPrices(task.worksiteId))[0]!;
  }
}

/** A quantity done on the site, on a task's share: the task's progress follows. */
@CommandHandler(RecordQuantityCommand)
export class RecordQuantityHandler implements ICommandHandler<RecordQuantityCommand> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  /**
   * Under a `clientId`, recorded once (`IRecordQuantity`): the same request
   * sent again is given back before any business check — the guards ran
   * already — and the key used for another request is refused.
   */
  async execute({ organizationId, shareId, userId, data }: RecordQuantityCommand): Promise<RecordedQuantity> {
    const key = data.clientId ? { clientId: data.clientId, requestDigest: quantityDigest(shareId, data) } : undefined;
    if (key) {
      const replay = await this.replayOf(key.clientId, userId, key.requestDigest);
      if (replay) {
        return replay;
      }
    }
    const share = await this.contract.findShare(shareId);
    if (!share) {
      throw new ResourceNotFoundException('TaskContractItem', shareId);
    }
    if (share.worksiteCompleted) {
      throw new WorksiteCompletedException();
    }
    try {
      return { entry: await this.contract.recordQuantity(organizationId, share, quantityEntry(data, share.worksiteStartsOn), userId, key), replayed: false };
    } catch (error) {
      // Sent twice at once: the other send took the key first — the same request is given back.
      if (key && error instanceof QuantityClientIdTakenException) {
        const raced = await this.replayOf(key.clientId, userId, key.requestDigest);
        if (raced) {
          return raced;
        }
      }
      throw error;
    }
  }

  /** The entry already taken under this key: the same request by the same author, given back; any other use, 409 — and nothing of it said. */
  private async replayOf(clientId: string, userId: string, digest: string): Promise<RecordedQuantity | null> {
    const found = await this.contract.findQuantityByClientId(clientId);
    if (!found) {
      return null;
    }
    if (found.enteredById !== userId || found.requestDigest !== digest) {
      throw new QuantityClientIdTakenException();
    }
    return { entry: found.entry, replayed: true };
  }
}

/** An entry, and whether it was recorded before — 200 then, 201 otherwise. */
export interface RecordedQuantity {
  entry: IQuantityEntry;
  replayed: boolean;
}

@QueryHandler(GetQuantitiesQuery)
export class GetQuantitiesHandler implements IQueryHandler<GetQuantitiesQuery> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  execute({ worksiteId, filter }: GetQuantitiesQuery): Promise<IQuantityEntry[]> {
    return this.contract.listQuantities(worksiteId, filter);
  }
}

/**
 * A recorded quantity, as it should have been — or cancelled, at 0 — with the
 * reason, kept with what it said before. The task's progress follows. An item
 * whose quantities are all cancelled stays measured: its price moves by an
 * amendment, as before.
 */
@CommandHandler(CorrectQuantityCommand)
export class CorrectQuantityHandler implements ICommandHandler<CorrectQuantityCommand> {
  constructor(
    @Inject(CONTRACT_PORT) private readonly contract: ContractPort,
    @Inject(ACCOUNT_DIRECTORY) private readonly accounts: AccountDirectory,
  ) {}

  async execute({ organizationId, entryId, corrector, data }: CorrectQuantityCommand): Promise<IQuantityEntry> {
    const entry = await this.contract.findEntry(entryId);
    if (!entry) {
      throw new ResourceNotFoundException('QuantityEntry', entryId);
    }
    if (entry.worksiteCompleted) {
      throw new WorksiteCompletedException();
    }
    const correction = quantityCorrection(data, entry.worksiteStartsOn);
    return this.contract.correctQuantity(organizationId, entry, correction, await namedAuthor(this.accounts, corrector.id));
  }
}

@QueryHandler(GetQuantityCorrectionsQuery)
export class GetQuantityCorrectionsHandler implements IQueryHandler<GetQuantityCorrectionsQuery> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  async execute({ entryId }: GetQuantityCorrectionsQuery): Promise<IQuantityCorrection[]> {
    if (!(await this.contract.findEntry(entryId))) {
      throw new ResourceNotFoundException('QuantityEntry', entryId);
    }
    return this.contract.listCorrections(entryId);
  }
}

/**
 * Along the road, where each layer was planned and where it is done. Metres
 * only — no price, so never budget:read. But it names the schedule's items
 * and the tasks: its route asks for worksite:read *and* contract:read, and an
 * outside party, who holds only the first, is refused. Do not drop the second.
 */
@QueryHandler(GetLinearViewQuery)
export class GetLinearViewHandler implements IQueryHandler<GetLinearViewQuery> {
  constructor(@Inject(CONTRACT_PORT) private readonly contract: ContractPort) {}

  execute({ organizationId, worksiteId, page, limit }: GetLinearViewQuery): Promise<ILinearView> {
    return this.contract.linearView(organizationId, worksiteId, page, limit);
  }
}
