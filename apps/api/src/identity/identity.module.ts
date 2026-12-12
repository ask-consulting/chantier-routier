import { Module } from '@nestjs/common';
import { AccessRequestModule } from '@src/app/access-request/access-request.module';
import { ConfigModule } from '@nestjs/config';
import { CqrsModule } from '@nestjs/cqrs';
import { JwtModule } from '@nestjs/jwt';
import { ChangePasswordHandler } from './application/commands/change-password.handler';
import { AcceptInvitationHandler } from './application/commands/accept-invitation.handler';
import { InviteUserHandler } from './application/commands/invite-user.handler';
import { ResendInvitationHandler } from './application/commands/resend-invitation.handler';
import { AcceptInvitationWithExistingAccountHandler } from './application/commands/accept-invitation-with-existing-account.handler';
import { SwitchAccountHandler } from './application/commands/switch-account.handler';
import { GetMyAccountsHandler } from './application/queries/get-my-accounts.handler';
import { GetMySessionsHandler } from './application/queries/get-my-sessions.handler';
import { RevokeOtherSessionsHandler, RevokeSessionHandler } from './application/commands/revoke-session.handler';
import { SESSIONS_PORT } from './domain/ports/sessions.port';
import { SessionsRepository } from './infrastructure/sessions/sessions.repository';
import { CancelInvitationHandler } from './application/commands/cancel-invitation.handler';
import { UpdatePreferencesHandler } from './application/commands/update-preferences.handler';
import { DeleteUserHandler } from './application/commands/delete-user.handler';
import { DemoLoginHandler } from './application/commands/demo-login.handler';
import { LoginHandler } from './application/commands/login.handler';
import { EndSessionHandler } from './application/commands/end-session.handler';
import { LogoutHandler } from './application/commands/logout.handler';
import { RefreshSessionHandler } from './application/commands/refresh-session.handler';
import { RegisterHandler } from './application/commands/register.handler';
import { UpdateUserHandler } from './application/commands/update-user.handler';
import { GetInvitationHandler } from './application/queries/get-invitation.handler';
import { GetInvitationsHandler } from './application/queries/get-invitations.handler';
import { UnlinkDeletedWorkerHandler } from './application/events/unlink-deleted-worker.handler';
import { GetUserByIdHandler } from './application/queries/get-user-by-id.handler';
import { GetUsersHandler } from './application/queries/get-users.handler';
import { InvitationIssuer } from './application/services/invitation-issuer.service';
import { InvitationCodes } from './application/services/invitation-code.service';
import { RequestInvitationCodeHandler } from './application/commands/request-invitation-code.handler';
import { ResetInvitationCodeTriesHandler } from './application/commands/reset-invitation-code-tries.handler';
import { SessionIssuer } from './application/services/session-issuer.service';
import identityConfig from './config/identity.config';
import { DailyPurge } from './application/services/daily-purge.service';
import { INVITATION_REPOSITORY_PORT } from './domain/ports/invitation-repository.port';
import { ASSISTANT_CONSENT_REPOSITORY_PORT } from './domain/ports/assistant-consent-repository.port';
import { AssistantConsentRepository } from './infrastructure/repositories/assistant-consent.repository';
import { ORGANIZATION_REPOSITORY_PORT } from './domain/ports/organization-repository.port';
import { PASSWORD_HASHER_PORT } from './domain/ports/password-hasher.port';
import { REFRESH_TOKEN_REPOSITORY_PORT } from './domain/ports/refresh-token-repository.port';
import { TOKEN_ISSUER_PORT } from './domain/ports/token-issuer.port';
import { USER_REPOSITORY_PORT } from './domain/ports/user-repository.port';
import { IdentityPrismaService } from './infrastructure/persistence/identity-prisma.service';
import { InvitationRepository } from './infrastructure/repositories/invitation.repository';
import { OrganizationRepository } from './infrastructure/repositories/organization.repository';
import { RefreshTokenRepository } from './infrastructure/repositories/refresh-token.repository';
import { UserRepository } from './infrastructure/repositories/user.repository';
import { JwtTokenIssuer } from './infrastructure/security/jwt-token-issuer';
import { ScryptPasswordHasher } from './infrastructure/security/scrypt-password-hasher';
import { AuthController } from './presentation/controllers/auth.controller';
import { InvitationController } from './presentation/controllers/invitation.controller';
import { FreshAccountGuard } from './presentation/guards/fresh-account.guard';
import { UserController } from './presentation/controllers/user.controller';
import { OrganizationController } from './presentation/controllers/organization.controller';
import { OrganizationSettingsModule } from './organization-settings.module';
import {
  GetAssistantHistoryHandler,
  GetOrganizationHandler,
  SetAssistantHandler,
  UpdateOrganizationHandler,
} from './application/organization.handlers';

const CommandHandlers = [
  RegisterHandler,
  RevokeSessionHandler,
  RevokeOtherSessionsHandler,
  LoginHandler,
  DemoLoginHandler,
  RefreshSessionHandler,
  LogoutHandler,
  EndSessionHandler,
  ChangePasswordHandler,
  InviteUserHandler,
  ResendInvitationHandler,
  CancelInvitationHandler,
  AcceptInvitationHandler,
  RequestInvitationCodeHandler,
  ResetInvitationCodeTriesHandler,
  SwitchAccountHandler,
  AcceptInvitationWithExistingAccountHandler,
  UpdatePreferencesHandler,
  UpdateUserHandler,
  DeleteUserHandler,
  UpdateOrganizationHandler,
  SetAssistantHandler,
];

/**
 * Identity reacting to the business side — through an event, the only channel
 * the wall allows. One entry today: an account loses its link when the worker
 * record it points at is deleted.
 */
const EventHandlers = [UnlinkDeletedWorkerHandler];

const QueryHandlers = [
  GetUsersHandler,
  GetUserByIdHandler,
  GetInvitationHandler,
  GetMyAccountsHandler,
  GetMySessionsHandler,
  GetInvitationsHandler,
  GetOrganizationHandler,
  GetAssistantHistoryHandler,
];

const Adapters = [
  { provide: USER_REPOSITORY_PORT, useClass: UserRepository },
  { provide: ORGANIZATION_REPOSITORY_PORT, useClass: OrganizationRepository },
  { provide: REFRESH_TOKEN_REPOSITORY_PORT, useClass: RefreshTokenRepository },
  { provide: SESSIONS_PORT, useClass: SessionsRepository },
  { provide: INVITATION_REPOSITORY_PORT, useClass: InvitationRepository },
  { provide: ASSISTANT_CONSENT_REPOSITORY_PORT, useClass: AssistantConsentRepository },
  { provide: PASSWORD_HASHER_PORT, useClass: ScryptPasswordHasher },
  { provide: TOKEN_ISSUER_PORT, useClass: JwtTokenIssuer },
];

/**
 * The Identity bounded context: tenants, accounts, sessions.
 *
 * It sits outside `src/app/` — the business modules — because it is meant to be
 * liftable into its own service: it owns its config (`identity.config`), its
 * database facade (`IdentityPrismaService`, three tables) and its own Postgres
 * schema. Business code never imports from here; all it ever sees of a caller is
 * the claim set inside a verified access token.
 *
 * Nothing is exported: every dependency on identity goes through HTTP, exactly
 * as it would across a network boundary.
 */
@Module({
  imports: [
    ConfigModule.forFeature(identityConfig),
    CqrsModule,
    JwtModule.register({}),
    OrganizationSettingsModule,
    AccessRequestModule,
  ],
  controllers: [AuthController, UserController, InvitationController, OrganizationController],
  providers: [
    DailyPurge,
    IdentityPrismaService,
    SessionIssuer,
    InvitationIssuer,
    InvitationCodes,
    FreshAccountGuard,
    ...CommandHandlers,
    ...QueryHandlers,
    ...EventHandlers,
    ...Adapters,
  ],
})
export class IdentityModule {}
