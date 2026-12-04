import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IAssistantConsent, IOrganization, IUpdateOrganization } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { Organization } from '../domain/entities/organization.entity';
import {
  ASSISTANT_CONSENT_REPOSITORY_PORT,
  AssistantConsentRepositoryPort,
} from '../domain/ports/assistant-consent-repository.port';
import { ORGANIZATION_REPOSITORY_PORT, OrganizationRepositoryPort } from '../domain/ports/organization-repository.port';
import { USER_REPOSITORY_PORT, UserRepositoryPort } from '../domain/ports/user-repository.port';

/**
 * The organization is not filtered by the tenant layer — it *is* the tenant —
 * so every message names it, and the controller only ever passes the caller's.
 */
export class GetOrganizationQuery {
  constructor(public readonly organizationId: string) {}
}

export class UpdateOrganizationCommand {
  constructor(
    public readonly organizationId: string,
    public readonly data: IUpdateOrganization,
  ) {}
}

export class SetAssistantCommand {
  constructor(
    public readonly organizationId: string,
    public readonly userId: string,
    public readonly enabled: boolean,
  ) {}
}

export class GetAssistantHistoryQuery {
  constructor(public readonly organizationId: string) {}
}

function toView(organization: Organization, consent: IAssistantConsent | null): IOrganization {
  return {
    id: organization.id,
    name: organization.name,
    currency: organization.currency,
    legalName: organization.legalName,
    taxId: organization.taxId,
    address: organization.address,
    phone: organization.phone,
    email: organization.email,
    assistant: consent?.enabled
      ? { enabled: true, since: consent.at, by: consent.by }
      : { enabled: false, since: consent?.at ?? null, by: consent?.by ?? null },
  };
}

abstract class WithOrganization {
  constructor(
    protected readonly organizations: OrganizationRepositoryPort,
    protected readonly consents: AssistantConsentRepositoryPort,
  ) {}

  protected async load(id: string): Promise<Organization> {
    const organization = await this.organizations.findById(id);
    if (!organization) {
      throw new ResourceNotFoundException('Organization', id);
    }
    return organization;
  }

  protected async view(organization: Organization): Promise<IOrganization> {
    return toView(organization, await this.consents.latest(organization.id));
  }
}

@QueryHandler(GetOrganizationQuery)
export class GetOrganizationHandler extends WithOrganization implements IQueryHandler<GetOrganizationQuery> {
  constructor(
    @Inject(ORGANIZATION_REPOSITORY_PORT) organizations: OrganizationRepositoryPort,
    @Inject(ASSISTANT_CONSENT_REPOSITORY_PORT) consents: AssistantConsentRepositoryPort,
  ) {
    super(organizations, consents);
  }

  async execute({ organizationId }: GetOrganizationQuery): Promise<IOrganization> {
    return this.view(await this.load(organizationId));
  }
}

/** Its facts change; its currency does not — every amount already stored means something in it. */
@CommandHandler(UpdateOrganizationCommand)
export class UpdateOrganizationHandler
  extends WithOrganization
  implements ICommandHandler<UpdateOrganizationCommand>
{
  constructor(
    @Inject(ORGANIZATION_REPOSITORY_PORT) organizations: OrganizationRepositoryPort,
    @Inject(ASSISTANT_CONSENT_REPOSITORY_PORT) consents: AssistantConsentRepositoryPort,
  ) {
    super(organizations, consents);
  }

  async execute({ organizationId, data }: UpdateOrganizationCommand): Promise<IOrganization> {
    const organization = await this.load(organizationId);
    return this.view(await this.organizations.save(organization.withDetails(data)));
  }
}

/**
 * Turns the assistant on or off. A row is added only when the state changes:
 * the history says who agreed and who withdrew, not who clicked twice.
 */
@CommandHandler(SetAssistantCommand)
export class SetAssistantHandler extends WithOrganization implements ICommandHandler<SetAssistantCommand> {
  constructor(
    @Inject(ORGANIZATION_REPOSITORY_PORT) organizations: OrganizationRepositoryPort,
    @Inject(ASSISTANT_CONSENT_REPOSITORY_PORT) consents: AssistantConsentRepositoryPort,
    @Inject(USER_REPOSITORY_PORT) private readonly users: UserRepositoryPort,
  ) {
    super(organizations, consents);
  }

  async execute({ organizationId, userId, enabled }: SetAssistantCommand): Promise<IOrganization> {
    const organization = await this.load(organizationId);
    const current = (await this.consents.latest(organizationId))?.enabled ?? false;
    if (current !== enabled) {
      const user = await this.users.findById(userId);
      await this.consents.add({
        organizationId,
        enabled,
        byId: userId,
        byName: user ? `${user.firstName} ${user.lastName}` : userId,
      });
    }
    return this.view(organization);
  }
}

@QueryHandler(GetAssistantHistoryQuery)
export class GetAssistantHistoryHandler implements IQueryHandler<GetAssistantHistoryQuery> {
  constructor(
    @Inject(ASSISTANT_CONSENT_REPOSITORY_PORT) private readonly consents: AssistantConsentRepositoryPort,
  ) {}

  execute({ organizationId }: GetAssistantHistoryQuery): Promise<IAssistantConsent[]> {
    return this.consents.history(organizationId);
  }
}
