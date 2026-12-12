import { IAccessGrant, IAddWorksiteTask, IInitializeWorksitePlan, IUpdateWorksiteTask } from '@chantia/shared';

/** Who is asking: their accesses decide which worksites they see. */
export interface Caller {
  id: string;
  grant: IAccessGrant;
}

export class GetWorksitePlanQuery {
  constructor(
    public readonly worksiteId: string,
    /** An outside party reads: the planning without the actual dates. */
    public readonly external: boolean,
  ) {}
}

export class InitializeWorksitePlanCommand {
  constructor(
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly data: IInitializeWorksitePlan,
  ) {}
}

export class DeleteWorksitePlanCommand {
  constructor(public readonly worksiteId: string) {}
}

export class AddWorksiteTaskCommand {
  constructor(
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly data: IAddWorksiteTask,
  ) {}
}

export class DeleteWorksiteTaskCommand {
  constructor(
    public readonly id: string,
    /** Who deletes it: named in the trace. */
    public readonly by: string,
  ) {}
}

export class UpdateWorksiteTaskCommand {
  constructor(
    public readonly id: string,
    public readonly data: IUpdateWorksiteTask,
  ) {}
}

export class UpdateTaskProgressCommand {
  constructor(
    public readonly caller: Caller,
    public readonly id: string,
    public readonly progress: number,
    /** The value read: changed meanwhile, 409 `progressChanged`. */
    public readonly previousProgress?: number,
  ) {}
}

export class GetWorksiteMembersQuery {
  constructor(
    public readonly worksiteId: string,
    /**
     * An outside party reads the company's people by name and profile name
     * only. Required, never defaulted: a forgotten value must not open the
     * full view (a right passed to a query is required, or closed by default).
     */
    public readonly forOutsideParty: boolean,
  ) {}
}

export class SetWorksiteMembersCommand {
  constructor(
    public readonly organizationId: string,
    /** Who sets the team: never their own line, nor the administrator's profile unless they hold it. */
    public readonly callerId: string,
    public readonly worksiteId: string,
    public readonly members: { userId: string; profileId: string }[],
  ) {}
}

export class GetMyWorksitesQuery {
  constructor(
    public readonly caller: Caller,
    public readonly today: string,
  ) {}
}

export class GetMyWorksiteQuery {
  constructor(
    public readonly caller: Caller,
    public readonly id: string,
    public readonly today: string,
  ) {}
}
