import { IWorksiteMember, IWorksiteTask } from '@chantia/shared';

export const WORKSITE_TEAM_PORT = Symbol('WORKSITE_TEAM_PORT');

/** A worksite with what « mes chantiers » needs to summarize it. */
export interface WorksiteWithPlan {
  id: string;
  code: string;
  name: string;
  client: string | null;
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  tasks: IWorksiteTask[];
  memberCount: number;
}

/** Who works where. No tenant in any signature: the Prisma layer scopes them. */
export interface WorksiteTeamPort {
  /** Whoever an access covers the worksite for, with the profile they hold on it. */
  listMembers(worksiteId: string): Promise<IWorksiteMember[]>;
  /** The ids, among these, of the organization's active accounts. */
  findActiveUserIds(userIds: string[]): Promise<string[]>;
  /** The ids, among these, of the organization's profiles. */
  findProfileIds(profileIds: string[]): Promise<string[]>;
  /**
   * Sets the team of one worksite: it leaves every access limited to a list of
   * worksites, then joins, for each member, their access with that profile —
   * made if they have none. Accesses on every worksite are not touched.
   */
  replaceMembers(
    organizationId: string,
    worksiteId: string,
    members: { userId: string; profileId: string }[],
  ): Promise<void>;
  /**
   * The worksites under way or upcoming among those the viewer may see, or the
   * one named by `id` whatever its status. `'all'`: every worksite.
   */
  findVisible(options: { worksiteIds: 'all' | string[]; id?: string }): Promise<WorksiteWithPlan[]>;
}
