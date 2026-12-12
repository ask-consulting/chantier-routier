import { ForbiddenException, Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import {
  grantAllows,
  IAccessGrant,
  ICreateSubcontract,
  ICreateSubcontractStatement,
  isDay,
  isSubcontractPercent,
  ISubcontractStatement,
  siteToday,
  subcontractStatementView,
  ISubcontract,
  ISubcontractAmendment,
  ISubcontractCreated,
  IUpdateSubcontract,
  isSubcontractAmount,
  isSubcontractRetentionRate,
  Permission,
  saysSomething,
  SUBCONTRACT_ERRORS,
  SUBCONTRACT_REASON_MAX,
  subcontractBalance,
  subcontractView,
} from '@chantia/shared';
import { ACCOUNT_NAMES, AccountNames } from '@shared/accounts/account-names.port';
import { UNNAMED_AUTHOR } from '@shared/accounts/named-author';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { SubcontractProblemsException, SubcontractRefusedException } from '../domain/subcontract.exceptions';
import { contractDigest } from '../domain/subcontract-digest';
import { SUBCONTRACT_PORT, SubcontractPort, SubcontractRow, SubcontractStatementKey } from '../domain/subcontract.port';

/** The caller as these routes need them: who, and what the guard loaded. */
export interface SubcontractCaller {
  id: string;
  grant: IAccessGrant;
}

/** Money is read under `budget:read` on this very worksite (docs/35 §4) — another worksite's grants nothing here. */
export const seesMoney = (caller: SubcontractCaller, worksiteId: string): boolean => grantAllows(caller.grant, Permission.BUDGET_READ, worksiteId);

export async function labelsOf(names: AccountNames, ids: readonly (string | null)[]): Promise<(id: string | null) => string | null> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))];
  const found = wanted.length === 0 ? [] : await names.names(wanted);
  const named = new Map(found.map((account) => [account.id, `${account.firstName} ${account.lastName}`.trim() || UNNAMED_AUTHOR]));
  return (id) => (id === null ? null : (named.get(id) ?? null));
}

/** A contract as it goes out: built whole, then `subcontractView` — a whitelist without `budget:read`. */
function viewOf(row: SubcontractRow, label: (id: string | null) => string | null, money: boolean): ISubcontract {
  const certified = row.lastStatement?.amount ?? 0;
  const balance = subcontractBalance(row, certified, row.paid);
  return subcontractView(
    {
      id: row.id,
      supplierId: row.supplierId,
      supplierName: row.supplierName,
      label: row.label,
      taskIds: row.taskIds,
      lastStatement: row.lastStatement ? { percent: row.lastStatement.percent, on: row.lastStatement.statedOn, byLabel: label(row.lastStatement.byId) } : null,
      version: row.version,
      amount: row.amount,
      retentionRateBp: row.retentionRateBp,
      certified: balance.certified,
      retention: balance.retention,
      paid: balance.paid,
      due: balance.due,
    },
    money,
  );
}

/** The contract's worksite, as the guard found it; gone meanwhile: 404, as unknown. */
async function worksiteOf(contracts: SubcontractPort, id: string): Promise<string> {
  const worksiteId = await contracts.worksiteOf(id);
  if (worksiteId === null) {
    throw new ResourceNotFoundException('Subcontract', id);
  }
  return worksiteId;
}

/** Once each, one or more: the lines a contract covers. */
function linesProblem(taskIds: readonly string[]): boolean {
  return taskIds.length === 0 || new Set(taskIds).size !== taskIds.length;
}

export class GetSubcontractsQuery {
  constructor(
    public readonly caller: SubcontractCaller,
    public readonly worksiteId: string,
  ) {}
}

@QueryHandler(GetSubcontractsQuery)
export class GetSubcontractsHandler implements IQueryHandler<GetSubcontractsQuery> {
  constructor(
    @Inject(SUBCONTRACT_PORT) private readonly contracts: SubcontractPort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ caller, worksiteId }: GetSubcontractsQuery): Promise<ISubcontract[]> {
    const rows = await this.contracts.list(worksiteId);
    const label = await labelsOf(this.names, rows.map((row) => row.lastStatement?.byId ?? null));
    const money = seesMoney(caller, worksiteId);
    return rows.map((row) => viewOf(row, label, money));
  }
}

export class CreateSubcontractCommand {
  constructor(
    public readonly organizationId: string,
    public readonly caller: SubcontractCaller,
    public readonly worksiteId: string,
    public readonly data: ICreateSubcontract,
  ) {}
}

/**
 * A contract, in the order docs/35 §5 sets: the right (the guard), then the
 * key — the same author's, on this worksite, asking the same: given back; any
 * other use 409, or an amount corrected since would be said recorded —
 * then the rules of what is sent, the supplier, and the lines under lock.
 */
@CommandHandler(CreateSubcontractCommand)
export class CreateSubcontractHandler implements ICommandHandler<CreateSubcontractCommand> {
  constructor(@Inject(SUBCONTRACT_PORT) private readonly contracts: SubcontractPort) {}

  async execute({ organizationId, caller, worksiteId, data }: CreateSubcontractCommand): Promise<ISubcontractCreated> {
    const requestDigest = contractDigest(worksiteId, data);
    const replay = await this.replayOf(data.requestId, caller, worksiteId, requestDigest);
    if (replay) {
      return replay;
    }
    const problems: { field: string; code: (typeof SUBCONTRACT_ERRORS)[keyof typeof SUBCONTRACT_ERRORS] }[] = [];
    if (!isSubcontractAmount(data.amount)) {
      problems.push({ field: 'amount', code: SUBCONTRACT_ERRORS.amountRange });
    }
    if (!isSubcontractRetentionRate(data.retentionRateBp)) {
      problems.push({ field: 'retentionRateBp', code: SUBCONTRACT_ERRORS.invalid });
    }
    if (linesProblem(data.taskIds)) {
      problems.push({ field: 'taskIds', code: SUBCONTRACT_ERRORS.invalid });
    }
    if (problems.length > 0) {
      throw new SubcontractProblemsException(problems);
    }
    if (!(await this.contracts.supplierLive(data.supplierId))) {
      throw new SubcontractRefusedException('supplierId', SUBCONTRACT_ERRORS.supplierUnknown);
    }
    try {
      const id = await this.contracts.create({
        organizationId,
        worksiteId,
        requestId: data.requestId,
        requestDigest,
        supplierId: data.supplierId,
        label: data.label.trim(),
        amount: data.amount,
        retentionRateBp: data.retentionRateBp,
        taskIds: data.taskIds,
        createdById: caller.id,
      });
      return { id, replayed: false };
    } catch (error) {
      // Sent twice at once: the other request took the key first — the same contract, given back.
      if (error instanceof SubcontractRefusedException && error.fieldErrors?.[0]?.code === SUBCONTRACT_ERRORS.requestIdTaken) {
        const raced = await this.replayOf(data.requestId, caller, worksiteId, requestDigest);
        if (raced) {
          return raced;
        }
      }
      throw error;
    }
  }

  private async replayOf(requestId: string, caller: SubcontractCaller, worksiteId: string, requestDigest: string): Promise<ISubcontractCreated | null> {
    const found = await this.contracts.byRequestId(requestId);
    if (!found) {
      return null;
    }
    if (found.createdById !== caller.id || found.worksiteId !== worksiteId || found.requestDigest !== requestDigest) {
      throw new SubcontractRefusedException('requestId', SUBCONTRACT_ERRORS.requestIdTaken);
    }
    return { id: found.id, replayed: true };
  }
}

export class UpdateSubcontractCommand {
  constructor(
    public readonly organizationId: string,
    public readonly caller: SubcontractCaller,
    public readonly id: string,
    public readonly data: IUpdateSubcontract,
  ) {}
}

/**
 * An amendment, a label, the lines. An amount without `budget:read` on the
 * worksite is refused 403 before anything is compared: `amountBelowCertified`
 * would otherwise tell the certified amount, one guess at a time.
 */
@CommandHandler(UpdateSubcontractCommand)
export class UpdateSubcontractHandler implements ICommandHandler<UpdateSubcontractCommand> {
  constructor(@Inject(SUBCONTRACT_PORT) private readonly contracts: SubcontractPort) {}

  async execute({ organizationId, caller, id, data }: UpdateSubcontractCommand): Promise<void> {
    const worksiteId = await worksiteOf(this.contracts, id);
    if (data.amount !== undefined && !seesMoney(caller, worksiteId)) {
      throw new ForbiddenException(`Missing permission: ${Permission.BUDGET_READ}`);
    }
    const problems: { field: string; code: (typeof SUBCONTRACT_ERRORS)[keyof typeof SUBCONTRACT_ERRORS] }[] = [];
    const reason = data.amendmentReason?.trim();
    if (data.amount !== undefined) {
      if (!isSubcontractAmount(data.amount)) {
        problems.push({ field: 'amount', code: SUBCONTRACT_ERRORS.amountRange });
      }
      if (reason === undefined || !saysSomething(reason)) {
        problems.push({ field: 'amendmentReason', code: SUBCONTRACT_ERRORS.amendmentNeedsReason });
      } else if (reason.length > SUBCONTRACT_REASON_MAX) {
        problems.push({ field: 'amendmentReason', code: SUBCONTRACT_ERRORS.invalid });
      }
    } else if (data.amendmentReason !== undefined) {
      // A reason with no amount says nothing kept: refused, never dropped unseen.
      problems.push({ field: 'amendmentReason', code: SUBCONTRACT_ERRORS.invalid });
    }
    if (data.taskIds !== undefined && linesProblem(data.taskIds)) {
      problems.push({ field: 'taskIds', code: SUBCONTRACT_ERRORS.invalid });
    }
    if (problems.length > 0) {
      throw new SubcontractProblemsException(problems);
    }
    const outcome = await this.contracts.change({
      organizationId,
      worksiteId,
      id,
      version: data.version,
      byId: caller.id,
      ...(data.amount !== undefined ? { amendment: { amount: data.amount, reason: reason! } } : {}),
      ...(data.label !== undefined ? { label: data.label.trim() } : {}),
      ...(data.taskIds !== undefined ? { taskIds: data.taskIds } : {}),
    });
    if (outcome === null) {
      throw new ResourceNotFoundException('Subcontract', id);
    }
  }
}

export class DeleteSubcontractCommand {
  constructor(
    public readonly organizationId: string,
    public readonly id: string,
  ) {}
}

/** Only a contract with nothing on it: no statement, no amendment, no payment. */
@CommandHandler(DeleteSubcontractCommand)
export class DeleteSubcontractHandler implements ICommandHandler<DeleteSubcontractCommand> {
  constructor(@Inject(SUBCONTRACT_PORT) private readonly contracts: SubcontractPort) {}

  async execute({ organizationId, id }: DeleteSubcontractCommand): Promise<void> {
    const worksiteId = await worksiteOf(this.contracts, id);
    if ((await this.contracts.remove(organizationId, worksiteId, id)) === null) {
      throw new ResourceNotFoundException('Subcontract', id);
    }
  }
}

export class GetSubcontractAmendmentsQuery {
  constructor(public readonly id: string) {}
}

/** All money: the route asks `budget:read` with `purchase:read`, on the contract's worksite. */
@QueryHandler(GetSubcontractAmendmentsQuery)
export class GetSubcontractAmendmentsHandler implements IQueryHandler<GetSubcontractAmendmentsQuery> {
  constructor(
    @Inject(SUBCONTRACT_PORT) private readonly contracts: SubcontractPort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ id }: GetSubcontractAmendmentsQuery): Promise<ISubcontractAmendment[]> {
    await worksiteOf(this.contracts, id);
    const rows = await this.contracts.amendments(id);
    const label = await labelsOf(this.names, rows.map((row) => row.byId));
    return rows.map((row) => ({ id: row.id, previousAmount: row.previousAmount, amount: row.amount, reason: row.reason, at: row.at.toISOString(), byLabel: label(row.byId) }));
  }
}

export class CreateSubcontractStatementCommand {
  constructor(
    public readonly organizationId: string,
    public readonly caller: SubcontractCaller,
    public readonly id: string,
    public readonly data: ICreateSubcontractStatement,
    public readonly now: Date = new Date(),
  ) {}
}

/**
 * A statement, in the order of a contract's creation: the right on the
 * contract's worksite (the guard), then the key — the same statement, by the
 * same author on this worksite and this contract, given back; any other use,
 * a percent, a day or a reason changed among them, 409 — then the rules,
 * and `basedOn` under the contract's lock. Its answer has no amount: written
 * without `budget:read`, it says nothing of the money either.
 */
@CommandHandler(CreateSubcontractStatementCommand)
export class CreateSubcontractStatementHandler implements ICommandHandler<CreateSubcontractStatementCommand> {
  constructor(@Inject(SUBCONTRACT_PORT) private readonly contracts: SubcontractPort) {}

  async execute({ organizationId, caller, id, data, now }: CreateSubcontractStatementCommand): Promise<ISubcontractCreated> {
    const worksiteId = await worksiteOf(this.contracts, id);
    const reason = data.reason === null || data.reason === undefined ? null : data.reason.trim();
    const asked = { percent: data.percent, statedOn: data.on, reason };
    const replay = await this.replayOf(data.requestId, caller, worksiteId, id, asked);
    if (replay) {
      return replay;
    }
    const problems: { field: string; code: (typeof SUBCONTRACT_ERRORS)[keyof typeof SUBCONTRACT_ERRORS] }[] = [];
    if (!isSubcontractPercent(data.percent)) {
      problems.push({ field: 'percent', code: SUBCONTRACT_ERRORS.percentRange });
    }
    // A day of the calendar, never ahead of the site's today (decided provisionally: docs/35 says no more).
    if (!isDay(data.on) || data.on > siteToday(now)) {
      problems.push({ field: 'on', code: SUBCONTRACT_ERRORS.invalid });
    }
    if (reason !== null && (!saysSomething(reason) || reason.length > SUBCONTRACT_REASON_MAX)) {
      problems.push({ field: 'reason', code: SUBCONTRACT_ERRORS.invalid });
    }
    if (problems.length > 0) {
      throw new SubcontractProblemsException(problems);
    }
    try {
      const stated = await this.contracts.state({ organizationId, worksiteId, subcontractId: id, requestId: data.requestId, basedOn: data.basedOn, percent: data.percent, on: data.on, reason, byId: caller.id });
      if (stated === null) {
        throw new ResourceNotFoundException('Subcontract', id);
      }
      return { id: stated, replayed: false };
    } catch (error) {
      // Sent twice at once: the other request took the key first — the same statement, given back.
      if (error instanceof SubcontractRefusedException && error.fieldErrors?.[0]?.code === SUBCONTRACT_ERRORS.requestIdTaken) {
        const raced = await this.replayOf(data.requestId, caller, worksiteId, id, asked);
        if (raced) {
          return raced;
        }
      }
      throw error;
    }
  }

  private async replayOf(
    requestId: string,
    caller: SubcontractCaller,
    worksiteId: string,
    id: string,
    asked: Pick<SubcontractStatementKey, 'percent' | 'statedOn' | 'reason'>,
  ): Promise<ISubcontractCreated | null> {
    const found = await this.contracts.statementByRequestId(requestId);
    if (!found) {
      return null;
    }
    const same = found.percent === asked.percent && found.statedOn === asked.statedOn && found.reason === asked.reason;
    if (!same || found.byId !== caller.id || found.worksiteId !== worksiteId || found.subcontractId !== id) {
      throw new SubcontractRefusedException('requestId', SUBCONTRACT_ERRORS.requestIdTaken);
    }
    return { id: found.id, replayed: true };
  }
}

export class GetSubcontractStatementsQuery {
  constructor(
    public readonly caller: SubcontractCaller,
    public readonly id: string,
  ) {}
}

/** The statements, newest first: the percent always — progress — the amount only under `budget:read`. */
@QueryHandler(GetSubcontractStatementsQuery)
export class GetSubcontractStatementsHandler implements IQueryHandler<GetSubcontractStatementsQuery> {
  constructor(
    @Inject(SUBCONTRACT_PORT) private readonly contracts: SubcontractPort,
    @Inject(ACCOUNT_NAMES) private readonly names: AccountNames,
  ) {}

  async execute({ caller, id }: GetSubcontractStatementsQuery): Promise<ISubcontractStatement[]> {
    const worksiteId = await worksiteOf(this.contracts, id);
    const rows = await this.contracts.statements(id);
    const label = await labelsOf(this.names, rows.map((row) => row.byId));
    const money = seesMoney(caller, worksiteId);
    return rows.map((row) => subcontractStatementView({ id: row.id, percent: row.percent, on: row.statedOn, reason: row.reason, byLabel: label(row.byId), amount: row.amount }, money));
  }
}

export const SUBCONTRACT_HANDLERS = [
  GetSubcontractsHandler,
  CreateSubcontractHandler,
  UpdateSubcontractHandler,
  DeleteSubcontractHandler,
  GetSubcontractAmendmentsHandler,
  CreateSubcontractStatementHandler,
  GetSubcontractStatementsHandler,
];
