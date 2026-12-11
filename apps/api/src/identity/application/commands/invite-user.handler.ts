import { Inject } from '@nestjs/common';
import { CommandHandler, EventBus, ICommandHandler } from '@nestjs/cqrs';
import { randomUUID } from 'node:crypto';
import { UserRole } from '@chantia/shared';
import { ACCESS_SYNC, AccessSync } from '@shared/auth';
import { WORKER_LOOKUP, WorkerLookup } from '@shared/workers/worker-lookup.port';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { User } from '../../domain/entities/user.entity';
import {
  ORGANIZATION_REPOSITORY_PORT,
  OrganizationRepositoryPort,
} from '../../domain/ports/organization-repository.port';
import {
  USER_REPOSITORY_PORT,
  UserRepositoryPort,
} from '../../domain/ports/user-repository.port';
import {
  EmailAlreadyUsedException,
  PersonGoneException,
  ExternalWithoutAccessException,
  RoleWithoutProfileException,
  UnknownWorkerException,
} from '../../domain/exceptions/identity.exceptions';
import { InvitationIssuer } from '../services/invitation-issuer.service';
import { UserInvitedEvent } from '../events/user-invited.event';
import { InviteUserCommand } from './invite-user.command';

export { INVITATION_PATH } from '../services/invitation-issuer.service';

export interface IssuedInvitation {
  user: User;
  /** Shown once and never stored — the database holds only the hash. */
  invitationPath: string;
  expiresAt: Date;
}

/**
 * Creates an account without a password and issues the link that sets one.
 *
 * The admin never chooses their team's passwords, and never learns them: the
 * invitee sets their own. That is the whole point of doing this rather than
 * `POST /users { password }`.
 *
 * The link itself is minted by `InvitationIssuer`, shared with the resend
 * command — cancelling what is outstanding, storing only a hash and sending the
 * mail are the same four steps whichever door you came through.
 *
 * `UserInvitedEvent` stays here rather than moving into the issuer: it says *a
 * person was invited*, which happens once. A resend mints a second link and
 * invites nobody new.
 */
@CommandHandler(InviteUserCommand)
export class InviteUserHandler implements ICommandHandler<InviteUserCommand> {
  constructor(
    @Inject(USER_REPOSITORY_PORT)
    private readonly users: UserRepositoryPort,
    @Inject(ORGANIZATION_REPOSITORY_PORT)
    private readonly organizations: OrganizationRepositoryPort,
    private readonly invitationIssuer: InvitationIssuer,
    private readonly events: EventBus,
    @Inject(ACCESS_SYNC) private readonly access: AccessSync,
    @Inject(WORKER_LOOKUP) private readonly workers: WorkerLookup,
  ) {}

  async execute(command: InviteUserCommand): Promise<IssuedInvitation> {
    const { organizationId, data, invitedById } = command;

    const email = User.normalizeEmail(data.email);
    // An account at this address here already: refused. Elsewhere is no
    // obstacle any more (PR 2b) — and the answer says nothing of it.
    if (await this.users.findByEmail(email)) {
      throw new EmailAlreadyUsedException(email);
    }
    // A person who already signs in elsewhere gets a second account — under
    // the name typed here, which is all this company will see until they join.
    const personId = await this.users.findPersonIdByEmail(email);

    const organization = await this.organizations.findById(organizationId);
    if (!organization) {
      throw new ResourceNotFoundException('Organization', organizationId);
    }
    // `null` is no role at all: only a named outside role makes an outside account.
    const external = data.externalRole != null;
    if (external && !data.accesses?.length) {
      throw new ExternalWithoutAccessException();
    }
    // `worker`, sent or by default, has no base profile: only with accesses.
    if (!external && (data.role ?? UserRole.WORKER) === UserRole.WORKER && !data.accesses?.length) {
      throw new RoleWithoutProfileException('accesses');
    }
    // Making an administrator — by role or by profile — is an administrator's to do;
    // so is naming the engineer, whose role opens the measurements (4b).
    // An outside party's staff role is ignored (it gets none); its accesses are checked below.
    await this.access.assertMayManage(invitedById, null, {
      role: external ? undefined : data.role,
      accesses: data.accesses,
      externalRole: data.externalRole ?? null,
    });
    // A worker of this company, or none: another company's id reads as unknown.
    // An outside party gets no worker at all, whatever was sent.
    if (!external && data.workerId && !(await this.workers.isCompanyWorker(data.workerId))) {
      throw new UnknownWorkerException();
    }
    // Before the account exists: a refused profile must not leave one behind.
    if (data.accesses) {
      await this.access.check(data.accesses, { external, externalRole: data.externalRole ?? null });
    }

    const draft = (person: string | null) =>
      User.create({
        id: randomUUID(),
        ...(person ? { personId: person } : {}),
        organizationId,
        email,
        // No password: the account exists, carries a role, and cannot yet
        // authenticate. `canAuthenticate()` refuses it until acceptance.
        passwordHash: null,
        firstName: data.firstName,
        lastName: data.lastName,
        // An outside party's role grants nothing (its accesses do) and it is
        // nobody's worker: both stay at their neutral values.
        role: external ? UserRole.WORKER : data.role,
        workerId: external ? null : data.workerId,
        locale: data.locale,
        externalRole: data.externalRole ?? null,
      });
    // The same work either way, and the same answer: no hashing, two writes.
    const user = await this.createAccount(draft, email, personId);

    // Chosen with the invitation: they replace the role's base profile, given on
    // save. Not atomic with it: should this fail — unlikely once checked — the
    // account keeps its role's base profile, and no invitation is sent.
    if (data.accesses) {
      await this.access.assign(organizationId, user.id, data.accesses, {
        external,
        externalRole: data.externalRole ?? null,
        invitedById,
      });
    }

    const { invitationPath, expiresAt } = await this.invitationIssuer.issueFor(user, invitedById);

    this.events.publish(
      new UserInvitedEvent(
        user.id,
        user.email,
        user.firstName,
        user.lastName,
        user.locale,
        organization.name,
        invitationPath,
        expiresAt,
        invitedById,
      ),
    );

    return { user, invitationPath, expiresAt };
  }

  /**
   * A new person with their account, or a second account for a known one —
   * and when two companies race on one address, the answer is still the one
   * the address deserves here: the loser of the race for « new person » joins
   * the person the winner made; a person removed meanwhile is made anew. A
   * 409 only ever means « already an account in this company ».
   */
  private async createAccount(draft: (person: string | null) => User, email: string, personId: string | null): Promise<User> {
    if (personId) {
      try {
        return await this.users.addAccount(draft(personId));
      } catch (error) {
        if (!(error instanceof PersonGoneException)) {
          throw error;
        }
      }
      return this.users.save(draft(null));
    }
    try {
      return await this.users.save(draft(null));
    } catch (error) {
      const madeMeanwhile = error instanceof EmailAlreadyUsedException ? await this.users.findPersonIdByEmail(email) : null;
      if (!madeMeanwhile) {
        throw error;
      }
      return this.users.addAccount(draft(madeMeanwhile));
    }
  }

}
