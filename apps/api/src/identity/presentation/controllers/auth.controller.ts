import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard, minutes } from '@nestjs/throttler';
import { AuthenticatedUser, CurrentUser, Public } from '@shared/auth';
import { IP_THROTTLER, SessionsRateLimit, SkipRateLimit } from '@shared/throttling';
import { AcceptInvitationCommand } from '../../application/commands/accept-invitation.command';
import { RequestInvitationCodeCommand } from '../../application/commands/request-invitation-code.command';
import { AcceptInvitationWithExistingAccountCommand } from '../../application/commands/accept-invitation-with-existing-account.command';
import { ChangePasswordCommand } from '../../application/commands/change-password.command';
import { UpdatePreferencesCommand } from '../../application/commands/update-preferences.command';
import { GetInvitationQuery } from '../../application/queries/get-invitation.query';
import { DemoLoginCommand } from '../../application/commands/demo-login.command';
import { LoginCommand } from '../../application/commands/login.command';
import { EndSessionCommand } from '../../application/commands/end-session.command';
import { LogoutCommand } from '../../application/commands/logout.command';
import { SwitchAccountCommand } from '../../application/commands/switch-account.command';
import { GetMyAccountsQuery } from '../../application/queries/get-my-accounts.query';
import { GetMySessionsQuery } from '../../application/queries/get-my-sessions.query';
import { RevokeOtherSessionsCommand, RevokeSessionCommand } from '../../application/commands/revoke-session.command';
import { SessionDeviceDto } from '../dto/session-device.dto';
import { RefreshSessionCommand } from '../../application/commands/refresh-session.command';
import { RegisterCommand } from '../../application/commands/register.command';
import { GetUserByIdQuery } from '../../application/queries/get-user-by-id.query';
import { IssuedSession } from '../../application/services/session-issuer.service';
import { User } from '../../domain/entities/user.entity';
import { FreshAccountGuard } from '../guards/fresh-account.guard';
import { isSessionAttempt, isWebSessionAttempt, SESSION_ATTEMPT_HEADER } from '@chantia/shared';
import type { IAccountChoice, IInvitationPreview, ISessionDevice } from '@chantia/shared';
import { AcceptInvitationDto, AcceptInvitationWithExistingAccountDto } from '../dto/accept-invitation.dto';
import { AuthSessionResponseDto } from '../dto/auth-session-response.dto';
import { InvitationPreviewDto } from '../dto/invitation-response.dto';
import { InvitationTokenDto } from '../dto/invitation-token.dto';
import { UpdatePreferencesDto } from '../dto/update-preferences.dto';
import { ChangePasswordDto } from '../dto/change-password.dto';
import { LoginDto } from '../dto/login.dto';
import { EndSessionDto } from '../dto/end-session.dto';
import { LogoutDto } from '../dto/logout.dto';
import { AccountChoiceDto, SwitchAccountDto } from '../dto/switch-account.dto';
import { RefreshSessionDto } from '../dto/refresh-session.dto';
import { RegisterDto } from '../dto/register.dto';
import { CurrentUserResponseDto } from '../dto/user-response.dto';

/**
 * Session lifecycle. The three token-minting routes are `@Public()` — they are
 * how a caller obtains the credential every other route demands.
 *
 * Rate-limited as a whole, because this is where credentials are tested: by
 * address, and by the email being tried so that rotating addresses buys nothing.
 * The routes that carry no credential opt out with `@SkipRateLimit()`.
 */
@ApiTags('Auth')
@Controller('auth')
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Public()
  @Post('register')
  @ApiOperation({
    summary: 'Create an organization with its first admin, and sign in',
    description:
      'Closed by default — the product serves a single organization. Answers 404 unless ' +
      'ALLOW_SELF_REGISTRATION=true. Accounts are created by invitation instead.',
  })
  @ApiResponse({ status: 201, type: AuthSessionResponseDto })
  @ApiResponse({ status: 409, description: 'Email already used' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async register(
    @Body() dto: RegisterDto,
    @Headers('user-agent') userAgent?: string,
  ): Promise<AuthSessionResponseDto> {
    const session = await this.commandBus.execute<RegisterCommand, IssuedSession>(
      new RegisterCommand(dto, userAgent ?? null),
    );
    return AuthSessionResponseDto.fromIssuedSession(session);
  }

  @Public()
  @Post('demo')
  @HttpCode(HttpStatus.OK)
  // Every visitor of the showcase shares this account: no per-account limit
  // (there is no email in the body), a roomier per-address one.
  @Throttle({ [IP_THROTTLER]: { limit: 60, ttl: minutes(1) } })
  @ApiOperation({
    summary: 'Open a session on the public demonstration’s account',
    description: 'No credentials. Answers 404 unless DEMO_ENABLED=true and the demo exists.',
  })
  @ApiResponse({ status: 200, type: AuthSessionResponseDto })
  @ApiResponse({ status: 404, description: 'No demonstration here' })
  async demo(@Headers('user-agent') userAgent?: string): Promise<AuthSessionResponseDto> {
    const session = await this.commandBus.execute<DemoLoginCommand, IssuedSession>(
      new DemoLoginCommand(userAgent ?? null),
    );
    return AuthSessionResponseDto.fromIssuedSession(session);
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Exchange credentials for a session' })
  @ApiResponse({ status: 200, type: AuthSessionResponseDto })
  @ApiResponse({ status: 401, description: 'Invalid email or password' })
  @ApiResponse({ status: 403, description: 'Account deactivated' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async login(
    @Body() dto: LoginDto,
    @Headers('user-agent') userAgent?: string,
  ): Promise<AuthSessionResponseDto> {
    const session = await this.commandBus.execute<LoginCommand, IssuedSession>(
      new LoginCommand(dto, userAgent ?? null),
    );
    return AuthSessionResponseDto.fromIssuedSession(session);
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Rotate a refresh token into a new session',
    description:
      'The presented token is revoked and replaced. Store the new refresh token: ' +
      'presenting the old one again is treated as a theft and kills every session.',
  })
  @ApiResponse({ status: 200, type: AuthSessionResponseDto })
  @ApiResponse({ status: 401, description: 'Invalid, expired or already-rotated token' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async refresh(
    @Body() dto: RefreshSessionDto,
    @Headers('user-agent') userAgent?: string,
    @Headers(SESSION_ATTEMPT_HEADER) attempt?: string,
  ): Promise<AuthSessionResponseDto> {
    const session = await this.commandBus.execute<RefreshSessionCommand, IssuedSession>(
      // Whole, as it was sent: its form is part of it.
      new RefreshSessionCommand(dto.refreshToken, userAgent ?? null, isSessionAttempt(attempt) || isWebSessionAttempt(attempt) ? attempt : null),
    );
    return AuthSessionResponseDto.fromIssuedSession(session);
  }

  @Public()
  @Post('invitation/preview')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'What the invitation page shows before asking for a password',
    description:
      'Public: the token is the credential — in the body, never in the address, which intermediaries ' +
      'log (#145). Returns only the invitee’s own details.',
  })
  @ApiResponse({ status: 200, type: InvitationPreviewDto })
  @ApiResponse({ status: 401, description: 'Unknown, already used or expired' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  previewInvitation(@Body() dto: InvitationTokenDto): Promise<InvitationPreviewDto> {
    return this.queryBus.execute<GetInvitationQuery, IInvitationPreview>(new GetInvitationQuery(dto.token));
  }

  @Public()
  @Post('invitation/code')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Send the code that, with this link, accepts the invitation — to the invited address',
    description:
      'Public: the token is the credential, in the body (#145). Always 202, the same for every link: ' +
      'the code, if the link is good and its limits allow (3 an hour, 10 in all), goes to the invited ' +
      'address only. It lasts 15 minutes.',
  })
  @ApiResponse({ status: 202, description: 'Asked for — never told whether it was sent' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async sendInvitationCode(@Body() dto: InvitationTokenDto): Promise<void> {
    await this.commandBus.execute(new RequestInvitationCodeCommand(dto.token));
  }

  /** Before #145: the token in the address. Kept while pages loaded before the change still call it. */
  @Public()
  @Get('invitation/:token')
  @ApiOperation({
    deprecated: true,
    summary: 'What the invitation page shows before asking for a password — use POST /auth/invitation/preview',
    description: 'Public: the token is the credential. Returns only the invitee’s own details.',
  })
  @ApiResponse({ status: 200, type: InvitationPreviewDto })
  @ApiResponse({ status: 401, description: 'Unknown, already used or expired' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async invitation(@Param('token') token: string): Promise<InvitationPreviewDto> {
    return this.queryBus.execute<GetInvitationQuery, IInvitationPreview>(
      new GetInvitationQuery(token),
    );
  }

  /** Before #145: the token in the address. Kept while pages loaded before the change still call it. */
  @Public()
  @Post('invitation/:token/code')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    deprecated: true,
    summary: 'Send the code to the invited address — use POST /auth/invitation/code',
    description:
      'Public: the token is the credential. Always 202, the same for every link: the code, if the ' +
      'link is good and its limits allow (3 an hour, 10 in all), goes to the invited address only. ' +
      'It lasts 15 minutes.',
  })
  @ApiResponse({ status: 202, description: 'Asked for — never told whether it was sent' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async requestInvitationCode(@Param('token') token: string): Promise<void> {
    await this.commandBus.execute(new RequestInvitationCodeCommand(token));
  }

  @Public()
  @Post('accept-invitation')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Set a password from an invitation link, and sign in',
    description:
      'Signs the person in straight away: somebody who has just chosen a password should ' +
      'not be asked to type it again.',
  })
  @ApiResponse({ status: 200, type: AuthSessionResponseDto })
  @ApiResponse({ status: 401, description: 'Unknown, already used or expired' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async acceptInvitation(
    @Body() dto: AcceptInvitationDto,
    @Headers('user-agent') userAgent?: string,
  ): Promise<AuthSessionResponseDto> {
    const session = await this.commandBus.execute<AcceptInvitationCommand, IssuedSession>(
      new AcceptInvitationCommand(dto.token, dto.code, dto.password, userAgent ?? null, {
        firstName: dto.firstName,
        lastName: dto.lastName,
      }),
    );
    return AuthSessionResponseDto.fromIssuedSession(session);
  }

  @Public()
  @Post('accept-invitation/existing-account')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Join a company from its invitation with the password you already have, and sign in',
    description:
      'For a person who already signs in to Chantia (the invitation page says so). The email is the ' +
      'invitation’s: attempts are limited by it and by IP, as a sign-in’s are. A wrong password does ' +
      'not spend the link.',
  })
  @ApiResponse({ status: 200, type: AuthSessionResponseDto })
  @ApiResponse({ status: 401, description: 'Unknown, spent or expired link, another address — or a wrong password' })
  @ApiResponse({ status: 403, description: 'Account deactivated' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async acceptInvitationWithExistingAccount(
    @Body() dto: AcceptInvitationWithExistingAccountDto,
    @Headers('user-agent') userAgent?: string,
  ): Promise<AuthSessionResponseDto> {
    const session = await this.commandBus.execute<AcceptInvitationWithExistingAccountCommand, IssuedSession>(
      new AcceptInvitationWithExistingAccountCommand(dto.token, dto.code, dto.email, dto.password, userAgent ?? null),
    );
    return AuthSessionResponseDto.fromIssuedSession(session);
  }

  @Patch('preferences')
  @SkipRateLimit()
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Change your own interface language',
    description: 'Stored on the account, so it follows you from the desktop to the phone.',
  })
  @ApiResponse({ status: 200, type: CurrentUserResponseDto })
  async updatePreferences(
    @CurrentUser() caller: AuthenticatedUser,
    @Body() dto: UpdatePreferencesDto,
  ): Promise<CurrentUserResponseDto> {
    const user = await this.commandBus.execute<UpdatePreferencesCommand, User>(
      new UpdatePreferencesCommand(caller.id, dto.locale),
    );
    // The same answer as /auth/me: an outside party's permissions are its grant's.
    return CurrentUserResponseDto.fromDomain(user, caller.external ? caller.grant : undefined);
  }

  @Get('accounts')
  @SkipRateLimit()
  @ApiBearerAuth()
  // As the switch: the account read fresh, still active.
  @UseGuards(FreshAccountGuard)
  @ApiOperation({
    summary: 'The companies you may switch to: your own usable accounts, this one marked',
    description: 'Read across companies, for you about yourself: their name and your role there, nothing else.',
  })
  @ApiResponse({ status: 200, type: AccountChoiceDto, isArray: true })
  myAccounts(@CurrentUser('id') accountId: string): Promise<IAccountChoice[]> {
    return this.queryBus.execute<GetMyAccountsQuery, IAccountChoice[]>(new GetMyAccountsQuery(accountId));
  }

  @Post('switch')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  // No `FreshAccountGuard`: the handler reads this account fresh itself, after the token —
  // a 403 or a 404 here always means that the token still stands.
  @ApiOperation({
    summary: 'Move this session to another of your accounts — one company at a time on a device',
    description:
      'This session’s refresh token is revoked as the new one is stored. Any id that is not one of ' +
      'your usable accounts — unknown, someone else’s, deactivated, not joined yet — answers 404.',
  })
  @ApiResponse({ status: 200, type: AuthSessionResponseDto })
  @ApiResponse({ status: 401, description: 'Not this session’s refresh token, or already used' })
  @ApiResponse({ status: 403, description: 'This account is deactivated; its token was not replaced' })
  @ApiResponse({ status: 404, description: 'Not one of your usable accounts; the token was not replaced' })
  async switchAccount(
    @CurrentUser('id') accountId: string,
    @Body() dto: SwitchAccountDto,
    @Headers('user-agent') userAgent?: string,
    @Headers(SESSION_ATTEMPT_HEADER) attempt?: string,
  ): Promise<AuthSessionResponseDto> {
    const session = await this.commandBus.execute<SwitchAccountCommand, IssuedSession>(
      new SwitchAccountCommand(accountId, dto.accountId, dto.refreshToken, userAgent ?? null, isSessionAttempt(attempt) ? attempt : null),
    );
    return AuthSessionResponseDto.fromIssuedSession(session);
  }

  @Get('sessions')
  // A read, like /auth/me: reloading the page never blocks anything.
  @SkipRateLimit()
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'My devices: the live sessions of the person, in every company',
    description: 'The device is named from a closed list only; no address, no token. `current` marks this one.',
  })
  @ApiResponse({ status: 200, type: SessionDeviceDto, isArray: true })
  mySessions(@CurrentUser() caller: AuthenticatedUser): Promise<ISessionDevice[]> {
    return this.queryBus.execute<GetMySessionsQuery, ISessionDevice[]>(new GetMySessionsQuery(caller.id, caller.sessionId));
  }

  // Before `:sessionId`, which it would otherwise match.
  @Post('sessions/revoke-others')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @SessionsRateLimit()
  @ApiOperation({ summary: 'End every other session of the person — never this one' })
  @ApiResponse({ status: 204, description: 'Ended' })
  @ApiResponse({ status: 401, description: 'An access token that names no session: renew it, then ask again' })
  async revokeOtherSessions(@CurrentUser() caller: AuthenticatedUser): Promise<void> {
    await this.commandBus.execute(new RevokeOtherSessionsCommand(caller.id, caller.sessionId));
  }

  @Delete('sessions/:sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @SessionsRateLimit()
  @ApiOperation({
    summary: 'End one of my sessions, and its access tokens at once',
    description: 'This one too: that is signing out. Someone else’s session and an unknown one get the same 404.',
  })
  @ApiResponse({ status: 204, description: 'Ended' })
  @ApiResponse({ status: 404, description: 'Not one of your live sessions' })
  async revokeSession(@CurrentUser('id') accountId: string, @Param('sessionId') sessionId: string): Promise<void> {
    await this.commandBus.execute(new RevokeSessionCommand(accountId, sessionId));
  }

  @Public()
  @Post('logout/session')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'End the session of a refresh token',
    description:
      'Public: the refresh token is the credential, as for a renewal, so signing out needs no valid access ' +
      'token. Always 204, the same for every token — known, unknown or already ended.',
  })
  @ApiResponse({ status: 204, description: 'The session of this token, if any, is ended' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async endSession(@Body() dto: EndSessionDto): Promise<void> {
    await this.commandBus.execute(new EndSessionCommand(dto.refreshToken));
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  // Never refuse a sign-out over a rate limit.
  @SkipRateLimit()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'End the given session, or all of them when no token is sent' })
  @ApiResponse({ status: 204, description: 'Logged out' })
  async logout(@CurrentUser('id') userId: string, @Body() dto: LogoutDto): Promise<void> {
    await this.commandBus.execute(new LogoutCommand(userId, dto.refreshToken ?? null));
  }

  @Post('change-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  // The only route here that changes a credential. Logout and preferences are
  // harmless on a deactivated account, and the rest are public.
  @UseGuards(FreshAccountGuard)
  @ApiOperation({
    summary: 'Change your own password',
    description: 'Every session is revoked, including the current one: sign in again after this.',
  })
  @ApiResponse({ status: 204, description: 'Password changed, sessions revoked' })
  @ApiResponse({
    status: 400,
    description:
      'The current password does not match (field `currentPassword`, code `form.errors.currentPasswordWrong`), ' +
      'or the new one breaks the policy (field `password`)',
  })
  @ApiResponse({ status: 401, description: 'The session is over: revoked, expired, or the account is gone' })
  @ApiResponse({ status: 403, description: 'Account deactivated' })
  @ApiResponse({ status: 429, description: 'Too many attempts' })
  async changePassword(
    @CurrentUser('id') userId: string,
    @Body() dto: ChangePasswordDto,
  ): Promise<void> {
    await this.commandBus.execute(new ChangePasswordCommand(userId, dto));
  }

  @Get('me')
  // Clients poll this one to notice a role change; it tests no credential.
  @SkipRateLimit()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The authenticated profile and the permissions it carries' })
  @ApiResponse({ status: 200, type: CurrentUserResponseDto })
  async me(@CurrentUser() caller: AuthenticatedUser): Promise<CurrentUserResponseDto> {
    // Read from the database rather than from the token: the profile may have
    // changed since it was issued, and this is the route a client polls to find out.
    const user = await this.queryBus.execute<GetUserByIdQuery, User>(
      new GetUserByIdQuery(caller.id),
    );
    // An outside party's role grants nothing: what it may do is its grant, cut
    // to the boundary — not what « worker » would carry.
    return CurrentUserResponseDto.fromDomain(user, caller.external ? caller.grant : undefined);
  }
}
