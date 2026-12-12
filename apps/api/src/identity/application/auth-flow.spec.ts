import type { Transaction } from '@shared/auth';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@chantia/shared';
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Invitation } from '../domain/entities/invitation.entity';
import { Organization } from '../domain/entities/organization.entity';
import { MAX_GRACE_LINKS, RefreshToken, ROTATION_GRACE_MS } from '../domain/entities/refresh-token.entity';
import { User } from '../domain/entities/user.entity';
import { InvitationRepositoryPort } from '../domain/ports/invitation-repository.port';
import { PasswordHasherPort } from '../domain/ports/password-hasher.port';
import { RefreshTokenRepositoryPort } from '../domain/ports/refresh-token-repository.port';
import { AttemptedRotation, IssuedOpaqueToken, TokenIssuerPort } from '../domain/ports/token-issuer.port';
import { AccountChanges, AccountFieldChanges, UserRepositoryPort } from '../domain/ports/user-repository.port';
import {
  AccountDisabledException,
  InvalidCredentialsException,
  InvalidInvitationCodeException,
  InvalidInvitationException,
  InvalidRefreshTokenException,
  WeakPasswordException,
} from '../domain/exceptions/identity.exceptions';
import { AcceptInvitationCommand } from './commands/accept-invitation.command';
import { AcceptInvitationWithExistingAccountCommand } from './commands/accept-invitation-with-existing-account.command';
import { AcceptInvitationWithExistingAccountHandler } from './commands/accept-invitation-with-existing-account.handler';
import { SwitchAccountCommand } from './commands/switch-account.command';
import { SwitchAccountHandler } from './commands/switch-account.handler';
import { GetMyAccountsHandler } from './queries/get-my-accounts.handler';
import { GetMyAccountsQuery } from './queries/get-my-accounts.query';
import { InvitationCodes } from './services/invitation-code.service';
import { AcceptInvitationHandler } from './commands/accept-invitation.handler';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { LoginCommand } from './commands/login.command';
import { LoginHandler } from './commands/login.handler';
import { RefreshSessionCommand } from './commands/refresh-session.command';
import { RefreshSessionHandler } from './commands/refresh-session.handler';

/** The code every invitation here was sent (#126), and the service that keeps its HMAC. */
const CODE = '042517';
const CODES = new InvitationCodes({ getOrThrow: () => ({ accessTokenSecret: 'test-secret' }) } as unknown as ConfigService);
import { ANSWER_AGAIN_MS, WEB_ANSWER_AGAIN_MS } from './services/answer-again';
import { SessionIssuer } from './services/session-issuer.service';

/**
 * The authentication journey, end to end: sign in, rotate, detect a stolen
 * token, accept an invitation.
 *
 * Until now every API test here covered a hole found after the fact — a
 * privilege escalation, a budget leak, the rate limiter. The journey itself,
 * which is the product's front door, was covered by nothing at all.
 *
 * These run the real handlers over in-memory doubles of the five ports. The
 * doubles are dumb on purpose: the behaviour under test is the handlers'
 * ordering and their refusals, and a clever fake would end up asserting itself.
 * What each *refusal* deliberately hides is the recurring theme, because that is
 * the part a later reader is most likely to "simplify" away.
 */

const ORG = 'org-1';
const PASSWORD = 'Correct-Horse-42!';

class FakePasswordHasher implements PasswordHasherPort {
  readonly simulateVerify = vi.fn(async (..._args: unknown[]) => {});

  async hash(plain: string): Promise<string> {
    return `hashed:${plain}`;
  }

  async verify(plain: string, encoded: string): Promise<boolean> {
    return `hashed:${plain}` === encoded;
  }
}

class FakeTokenIssuer implements TokenIssuerPort {
  private counter = 0;

  async issueAccessToken(): Promise<{ token: string; expiresIn: number }> {
    return { token: `access-${++this.counter}`, expiresIn: 300 };
  }

  issueRefreshToken(rotation?: AttemptedRotation): IssuedOpaqueToken {
    const minted = this.mint('refresh', 60_000);
    const token = rotation ? this.tokenFor(rotation) : minted.token;
    return { ...minted, token, tokenHash: this.hashToken(token) };
  }

  tokenFor({ kind, presented, id, sessionId, userId, attempt }: AttemptedRotation): string {
    return `made:${JSON.stringify([kind, presented, id, sessionId, userId, attempt])}`;
  }

  issueInvitationToken(): IssuedOpaqueToken {
    return this.mint('invitation', 600_000);
  }

  hashToken(token: string): string {
    return `sha256:${token}`;
  }

  private mint(prefix: string, ttlMs: number): IssuedOpaqueToken {
    const token = `${prefix}-${++this.counter}`;
    return { token, tokenHash: this.hashToken(token), expiresAt: new Date(Date.now() + ttlMs) };
  }
}

class InMemoryUsers implements UserRepositoryPort {
  readonly rows = new Map<string, User>();

  async findByEmail(email: string): Promise<User | null> {
    return [...this.rows.values()].find((u) => u.email === email) ?? null;
  }

  /** Wrong invitation codes per account (#126), as the repository counts them. */
  readonly codeFailures = new Map<string, number>();

  async spendAccountCodeTry(account: { id: string }, _at: Date, limits: { max: number }): Promise<boolean> {
    const failures = this.codeFailures.get(account.id) ?? 0;
    if (failures >= limits.max) {
      return false;
    }
    this.codeFailures.set(account.id, failures + 1);
    return true;
  }

  async giveBackAccountCodeTry(account: { id: string }): Promise<void> {
    this.codeFailures.set(account.id, Math.max(0, (this.codeFailures.get(account.id) ?? 0) - 1));
  }

  /** The person behind an address, in any company: here, an account's person id. */
  async findPersonIdByEmail(email: string): Promise<string | null> {
    return [...this.rows.values()].find((u) => u.email === email)?.personId ?? null;
  }

  /** A second account for a known person: kept as given (the typed name is what is shown). */
  async addAccount(user: User): Promise<User> {
    this.rows.set(user.id, user);
    return user;
  }

  /** The person's usable accounts, every company here being « Org ». */
  async accountChoicesOf(personId: string) {
    return [...this.rows.values()]
      .filter((u) => u.personId === personId && u.canAuthenticate())
      .map((u) => ({ accountId: u.id, organizationId: u.organizationId, organizationName: `Org ${u.organizationId}`, role: u.role, externalRole: u.externalRole }));
  }

  async openAccountOfPerson(personId: string, accountId: string): Promise<User | null> {
    const chosen = (await this.accountChoicesOf(personId)).find((choice) => choice.accountId === accountId);
    return chosen ? (this.rows.get(accountId) ?? null) : null;
  }

  /** As the repository: a usable account first, else the person's first one. */
  async findSignInAccount(email: string): Promise<User | null> {
    const mine = [...this.rows.values()].filter((u) => u.email === email);
    return mine.find((u) => u.canAuthenticate()) ?? mine[0] ?? null;
  }

  async findById(id: string): Promise<User | null> {
    return this.rows.get(id) ?? null;
  }

  async save(user: User): Promise<User> {
    this.rows.set(user.id, user);
    return user;
  }

  async change(
    id: string,
    changes: AccountChanges,
    underLock?: (current: User, tx: Transaction) => Promise<void>,
  ): Promise<User> {
    const current = this.rows.get(id);
    if (!current) {
      throw new Error(`no account ${id}`);
    }
    await underLock?.(current, {} as Transaction);
    const next = current.withProfile(changes);
    this.rows.set(id, next);
    return next;
  }

  /** One person, one account, in these flows. */
  async accountIdsOfPerson(id: string): Promise<string[]> {
    const me = this.rows.get(id);
    return [...this.rows.values()].filter((user) => me && user.personId === me.personId).map((user) => user.id);
  }

  /** Only the columns named, as the real one: activation and role are never touched. */
  async update(id: string, changes: AccountFieldChanges): Promise<User> {
    let user = this.rows.get(id);
    if (!user) {
      throw new Error(`no account ${id}`);
    }
    if (changes.passwordHash !== undefined) user = user.withPasswordHash(changes.passwordHash);
    if (changes.lastLoginAt !== undefined) user = user.withLastLoginAt(changes.lastLoginAt);
    if (changes.locale !== undefined) user = user.withLocale(changes.locale);
    if (changes.workerId !== undefined) user = user.withProfile({ workerId: null });
    this.rows.set(id, user);
    return user;
  }

  async search(): Promise<never> {
    throw new Error('not used by the authentication journey');
  }

  async findByWorkerId(workerId: string): Promise<User | null> {
    return [...this.rows.values()].find((u) => u.workerId === workerId) ?? null;
  }

  async delete(id: string): Promise<void> {
    this.rows.delete(id);
  }
}

class InMemoryRefreshTokens implements RefreshTokenRepositoryPort {
  readonly rows = new Map<string, RefreshToken>();
  /** Every save, in order — the rotation's ordering is part of the contract. */
  readonly writes: RefreshToken[] = [];

  async findByTokenHash(tokenHash: string): Promise<RefreshToken | null> {
    return [...this.rows.values()].find((t) => t.tokenHash === tokenHash) ?? null;
  }

  async findById(id: string): Promise<RefreshToken | null> {
    return this.rows.get(id) ?? null;
  }

  async save(token: RefreshToken): Promise<RefreshToken> {
    this.rows.set(token.id, token);
    this.writes.push(token);
    return token;
  }

  /** Both, or neither: the old one still live, or nothing happens. */
  async replace(old: RefreshToken, next: RefreshToken, inGrace = false): Promise<RefreshToken> {
    if (!this.rows.get(old.id)?.isUsable()) {
      throw new InvalidRefreshTokenException();
    }
    await this.save(next);
    await this.save(old.revoke(next.id, new Date(), inGrace));
    return next;
  }

  async revokeAllForUser(userId: string, at: Date = new Date()): Promise<void> {
    for (const [id, token] of this.rows) {
      if (token.userId === userId && !token.isRevoked()) {
        this.rows.set(id, token.revoke(null, at));
      }
    }
  }

  async revokeSession(sessionId: string): Promise<void> {
    for (const [id, token] of this.rows) {
      if (token.sessionId === sessionId && !token.isRevoked()) {
        this.rows.set(id, token.revoke());
      }
    }
  }

  async deleteExpired(): Promise<number> {
    return 0;
  }

  live(userId: string): RefreshToken[] {
    return [...this.rows.values()].filter((t) => t.userId === userId && t.isUsable());
  }
}

class InMemoryInvitations implements InvitationRepositoryPort {
  readonly rows = new Map<string, Invitation>();

  /** Tries taken on each invitation's code; a code past its tries, or spent, is gone. */
  readonly tries = new Map<string, number>();
  readonly spent = new Set<string>();

  /** Acceptance writes the account too, in one transaction — here, the same map. */
  constructor(private readonly users: InMemoryUsers) {}

  /** Every invitation here has been sent CODE (#126): its hash, as the repository keeps it. */
  private codeOf(invitationId: string): string {
    return CODES.hash(invitationId, CODE);
  }

  async issueCode(): Promise<boolean> {
    return true;
  }

  async mayReissue(): Promise<boolean> {
    return true;
  }

  async spendCodeTry(invitationId: string, _at: Date, maxAttempts: number): Promise<string | null> {
    const tries = this.tries.get(invitationId) ?? 0;
    if (this.spent.has(invitationId) || tries >= maxAttempts) {
      return null;
    }
    this.tries.set(invitationId, tries + 1);
    return this.codeOf(invitationId);
  }

  async giveBackCodeTry(invitationId: string): Promise<void> {
    this.tries.set(invitationId, Math.max(0, (this.tries.get(invitationId) ?? 0) - 1));
  }

  async findByTokenHash(tokenHash: string): Promise<Invitation | null> {
    return [...this.rows.values()].find((i) => i.tokenHash === tokenHash) ?? null;
  }

  async save(invitation: Invitation): Promise<Invitation> {
    this.rows.set(invitation.id, invitation);
    return invitation;
  }

  async revokeOutstandingFor(): Promise<number> {
    return 0;
  }

  async acceptWithPassword(
    invitationId: string,
    tokenHash: string,
    userId: string,
    passwordHash: string,
    at: Date,
    codeHash: string,
  ): Promise<boolean> {
    const invitation = this.rows.get(invitationId);
    const account = await this.users.findById(userId);
    if (
      !invitation?.isUsable(at) ||
      invitation.userId !== userId ||
      invitation.tokenHash !== tokenHash ||
      !account?.active ||
      codeHash !== this.codeOf(invitationId) ||
      this.spent.has(invitationId)
    ) {
      return false;
    }
    this.spent.add(invitationId);
    this.rows.set(invitationId, invitation.accept(at));
    const updated = await this.users.update(userId, { passwordHash, lastLoginAt: at });
    // Accepting joins the account, as the repository does.
    this.users.rows.set(userId, User.create({ ...updated, joinedAt: at }));
    return true;
  }

  async joinWithExistingAccount(invitationId: string, tokenHash: string, userId: string, at: Date, codeHash: string): Promise<boolean> {
    const invitation = this.rows.get(invitationId);
    const account = await this.users.findById(userId);
    if (
      !invitation?.isUsable(at) ||
      invitation.userId !== userId ||
      invitation.tokenHash !== tokenHash ||
      !account?.active ||
      codeHash !== this.codeOf(invitationId) ||
      this.spent.has(invitationId)
    ) {
      return false;
    }
    this.spent.add(invitationId);
    this.rows.set(invitationId, invitation.accept(at));
    // Joined; the person — and their password — untouched.
    this.users.rows.set(userId, User.create({ ...account, joinedAt: at }));
    return true;
  }

  async reissue(): Promise<'reissued'> {
    throw new Error('not used by the authentication journey');
  }

  /** Wrong codes per address (#126), as the repository counts them. */
  readonly addressFailures = new Map<string, number>();

  async spendAddressCodeTry(address: { organizationId: string; key: string }, _at: Date, limits: { max: number }): Promise<boolean> {
    const key = `${address.organizationId}/${address.key}`;
    const failures = this.addressFailures.get(key) ?? 0;
    if (failures >= limits.max) {
      return false;
    }
    this.addressFailures.set(key, failures + 1);
    return true;
  }

  async giveBackAddressCodeTry(address: { organizationId: string; key: string }): Promise<void> {
    const key = `${address.organizationId}/${address.key}`;
    this.addressFailures.set(key, Math.max(0, (this.addressFailures.get(key) ?? 0) - 1));
  }

  async resetAddressCodeTries(): Promise<boolean> {
    return true;
  }

  async deleteExpired(): Promise<number> {
    return 0;
  }

  async findById(id: string): Promise<Invitation | null> {
    return this.rows.get(id) ?? null;
  }

  async search(): Promise<never> {
    throw new Error('not used by the authentication journey');
  }
}

function setup() {
  const users = new InMemoryUsers();
  const refreshTokens = new InMemoryRefreshTokens();
  const invitations = new InMemoryInvitations(users);
  const hasher = new FakePasswordHasher();
  const tokenIssuer = new FakeTokenIssuer();
  const sessionIssuer = new SessionIssuer(tokenIssuer, refreshTokens, {
    findById: async () => Organization.create({ id: 'org-1', name: 'Org', currency: 'EUR' }),
    save: async (organization) => organization,
    createWithOwner: async () => {
      throw new Error('not used by these flows');
    },
  });

  const config = {
    getOrThrow: () => ({ minPasswordLength: 12 }),
  } as unknown as ConfigService;

  return {
    users,
    refreshTokens,
    invitations,
    hasher,
    tokenIssuer,
    login: new LoginHandler(users, hasher, sessionIssuer),
    refresh: new RefreshSessionHandler(refreshTokens, users, tokenIssuer, sessionIssuer),
    accept: new AcceptInvitationHandler(
      invitations,
      users,
      hasher,
      tokenIssuer,
      sessionIssuer,
      config,
      CODES,
    ),
    acceptExisting: new AcceptInvitationWithExistingAccountHandler(invitations, users, hasher, tokenIssuer, sessionIssuer, CODES),
    switchAccount: new SwitchAccountHandler(users, refreshTokens, tokenIssuer, sessionIssuer),
    myAccounts: new GetMyAccountsHandler(users),
  };
}

type Harness = ReturnType<typeof setup>;

function anAccount(
  harness: Harness,
  overrides: Partial<{ active: boolean; passwordHash: string | null; email: string }> = {},
): User {
  const user = User.create({
    id: 'user-1',
    organizationId: ORG,
    email: overrides.email ?? 'chef@chantier.fr',
    passwordHash:
      overrides.passwordHash === undefined ? `hashed:${PASSWORD}` : overrides.passwordHash,
    firstName: 'Amine',
    lastName: 'Ben Salah',
    role: UserRole.SITE_MANAGER,
    active: overrides.active ?? true,
    // With a password, the account was joined; without, it is an invitation.
    joinedAt: overrides.passwordHash === null ? null : new Date('2026-11-01'),
  });
  harness.users.rows.set(user.id, user);
  return user;
}

describe('signing in', () => {
  let h: Harness;
  beforeEach(() => {
    h = setup();
  });

  it('issues a session and records the visit', async () => {
    anAccount(h);

    const session = await h.login.execute(
      new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, 'Safari'),
    );

    expect(session.accessToken).toBeTruthy();
    expect(session.refreshToken).toBeTruthy();
    expect(session.expiresIn).toBe(300);
    expect(session.currency).toBe('EUR');
    expect(h.users.rows.get('user-1')?.lastLoginAt).toBeInstanceOf(Date);
    expect(h.refreshTokens.live('user-1')).toHaveLength(1);
  });

  it('accepts the address in any casing it was typed', async () => {
    anAccount(h);

    const session = await h.login.execute(
      new LoginCommand({ email: '  CHEF@Chantier.FR ', password: PASSWORD }, null),
    );

    expect(session.user.id).toBe('user-1');
  });

  it('refuses a wrong password', async () => {
    anAccount(h);

    await expect(
      h.login.execute(new LoginCommand({ email: 'chef@chantier.fr', password: 'wrong' }, null)),
    ).rejects.toThrow(InvalidCredentialsException);
  });

  /**
   * Returning early on an unknown address makes it measurably faster than a
   * wrong password, which is the whole signal an enumeration probe needs. The
   * handler burns the same CPU instead — and that only holds while this call
   * is actually made.
   */
  it('burns the same work on an unknown address as on a wrong password', async () => {
    await expect(
      h.login.execute(new LoginCommand({ email: 'nobody@chantier.fr', password: PASSWORD }, null)),
    ).rejects.toThrow(InvalidCredentialsException);

    expect(h.hasher.simulateVerify).toHaveBeenCalledOnce();
  });

  /**
   * An invited account that never accepted exists and carries a role, but has
   * no password. Answering anything other than "invalid credentials" would
   * confirm the address to whoever is probing.
   */
  it('treats an invited-but-never-accepted account exactly like an unknown one', async () => {
    anAccount(h, { passwordHash: null });

    await expect(
      h.login.execute(new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, null)),
    ).rejects.toThrow(InvalidCredentialsException);

    expect(h.hasher.simulateVerify).toHaveBeenCalledOnce();
  });

  it('tells a disabled account so, once it has proved who it is', async () => {
    anAccount(h, { active: false });

    await expect(
      h.login.execute(new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, null)),
    ).rejects.toThrow(AccountDisabledException);
  });

  /**
   * The order of the two checks is the point. Were `active` tested before the
   * password, anyone could learn which addresses are disabled accounts without
   * knowing a single password.
   */
  it('does not reveal that a disabled account exists to someone guessing', async () => {
    anAccount(h, { active: false });

    await expect(
      h.login.execute(new LoginCommand({ email: 'chef@chantier.fr', password: 'wrong' }, null)),
    ).rejects.toThrow(InvalidCredentialsException);
  });

  it('leaves no session behind when it refuses', async () => {
    anAccount(h, { active: false });

    await expect(
      h.login.execute(new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, null)),
    ).rejects.toThrow();

    expect(h.refreshTokens.rows.size).toBe(0);
  });
});

describe('rotating a session', () => {
  let h: Harness;
  beforeEach(() => {
    h = setup();
  });

  async function signIn(): Promise<string> {
    anAccount(h);
    const session = await h.login.execute(
      new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, null),
    );
    return session.refreshToken;
  }

  it('hands back a different token and retires the old one', async () => {
    const first = await signIn();

    const session = await h.refresh.execute(new RefreshSessionCommand(first, null));

    expect(session.refreshToken).not.toBe(first);
    expect(h.refreshTokens.live('user-1')).toHaveLength(1);
  });

  it('links the retired token to its replacement, so a family can be traced', async () => {
    const first = await signIn();

    const session = await h.refresh.execute(new RefreshSessionCommand(first, null));

    const retired = await h.refreshTokens.findByTokenHash(h.tokenIssuer.hashToken(first));
    const issued = await h.refreshTokens.findByTokenHash(
      h.tokenIssuer.hashToken(session.refreshToken),
    );
    expect(retired?.isRevoked()).toBe(true);
    expect(retired?.replacedBy).toBe(issued?.id);
  });

  /**
   * The replacement is persisted before the old one is revoked. If that write
   * order flipped and the second failed, the client would be left holding two
   * dead tokens and no way back in.
   */
  it('persists the replacement before revoking what it replaces', async () => {
    const first = await signIn();
    h.refreshTokens.writes.length = 0;

    await h.refresh.execute(new RefreshSessionCommand(first, null));

    expect(h.refreshTokens.writes).toHaveLength(2);
    expect(h.refreshTokens.writes[0].isRevoked()).toBe(false);
    expect(h.refreshTokens.writes[1].isRevoked()).toBe(true);
  });

  it('refuses a token it has never issued', async () => {
    await signIn();

    await expect(
      h.refresh.execute(new RefreshSessionCommand('made-up', null)),
    ).rejects.toThrow(InvalidRefreshTokenException);
  });

  it('refuses an expired token', async () => {
    anAccount(h);
    await h.refreshTokens.save(
      RefreshToken.issue({
        id: 'stale',
        userId: 'user-1',
        tokenHash: h.tokenIssuer.hashToken('yesterday'),
        expiresAt: new Date(Date.now() - 1),
      }),
    );

    await expect(
      h.refresh.execute(new RefreshSessionCommand('yesterday', null)),
    ).rejects.toThrow(InvalidRefreshTokenException);
  });

  /**
   * A token presented twice, its replacement presented too, is the tell-tale
   * of a theft. We cannot know which of the two callers is the thief, so both
   * lose every session. Its replacement never presented, the answer may simply
   * be lost: that session ends, the person's other devices stay.
   */
  /** Past the grace two tabs renewing together get. */
  const later = () => vi.setSystemTime(Date.now() + ROTATION_GRACE_MS + 1_000);
  afterEach(() => {
    vi.useRealTimers();
  });

  /** The sessions still standing, by the token each holds. */
  const standing = () => h.refreshTokens.live('user-1').map((token) => token.id);
  const replayed = (token: string) => expect(h.refresh.execute(new RefreshSessionCommand(token, null))).rejects.toThrow(InvalidRefreshTokenException);

  it('ends every session of the person when a retired token comes back, the one after it presented since', async () => {
    const first = await signIn();
    await signIn();
    const next = await h.refresh.execute(new RefreshSessionCommand(first, null));
    await h.refresh.execute(new RefreshSessionCommand(next.refreshToken, null));
    vi.useFakeTimers({ toFake: ['Date'] });
    later();
    await replayed(first);
    expect(standing()).toEqual([]);
  });

  it('ends its session alone when the answer was lost — nothing after it ever presented, however many were renewed for it within the grace', async () => {
    const other = await tokenOf(await signIn());
    // None, then as many as the grace allows: written here, not read from the code.
    for (const again of [0, 1, 2, 3]) {
      vi.useRealTimers();
      const first = await signIn();
      const { sessionId } = await tokenOf(first);
      for (let time = 0; time <= again; time += 1) {
        await h.refresh.execute(new RefreshSessionCommand(first, null));
      }
      vi.useFakeTimers({ toFake: ['Date'] });
      later();
      expect(h.refreshTokens.live('user-1').filter((token) => token.sessionId === sessionId)).toHaveLength(1);
      await replayed(first);
      expect(standing()).toEqual([other.id]);
    }
  });

  it.each([
    ['ended from « Mes appareils »', (first: RefreshToken) => h.refreshTokens.revokeSession(first.sessionId)],
    ['expired', async (first: RefreshToken) => {
      const next = h.refreshTokens.rows.get(first.replacedBy!)!;
      await h.refreshTokens.save(RefreshToken.issue({ ...next, expiresAt: new Date(Date.now() - 1) }));
    }],
  ])('writes nothing at all when the one after it, never presented, is %s', async (_how, over) => {
    const other = await tokenOf(await signIn());
    const first = await signIn();
    await h.refresh.execute(new RefreshSessionCommand(first, null));
    await over(await tokenOf(first));
    vi.useFakeTimers({ toFake: ['Date'] });
    later();
    const ending = vi.spyOn(h.refreshTokens, 'revokeSession');
    await replayed(first);
    expect(standing()).toEqual([other.id]);
    expect(ending).not.toHaveBeenCalled();
  });

  it('ends every session when the one after it was presented, its session ended since', async () => {
    await signIn();
    const first = await signIn();
    const next = await h.refresh.execute(new RefreshSessionCommand(first, null));
    await h.refresh.execute(new RefreshSessionCommand(next.refreshToken, null));
    await h.refreshTokens.revokeSession((await tokenOf(first)).sessionId);
    vi.useFakeTimers({ toFake: ['Date'] });
    later();
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    await replayed(first);
    expect(standing()).toEqual([]);
    // Said by ids, never by token.
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/presented again: account user-1, session .* revoking every session/));
    expect(warn.mock.calls.flat().join(' ')).not.toContain(first);
    warn.mockRestore();
  });

  it.each(['missing', 'of another session', 'past the longest the grace can make'])('ends every session when the chain cannot be read: a link %s', async (what) => {
    await signIn();
    const first = await signIn();
    await h.refresh.execute(new RefreshSessionCommand(first, null));
    const next = h.refreshTokens.rows.get((await tokenOf(first)).replacedBy!)!;
    if (what === 'missing') {
      h.refreshTokens.rows.delete(next.id);
    } else if (what === 'of another session') {
      h.refreshTokens.rows.set(next.id, RefreshToken.issue({ ...next, sessionId: 'another' }));
    } else {
      let link = next;
      for (let n = 1; n <= 4; n += 1) {
        const after = RefreshToken.issue({ ...next, id: `link-${n}`, tokenHash: `h-${n}` });
        await h.refreshTokens.replace(link, after, true);
        link = after;
      }
    }
    vi.useFakeTimers({ toFake: ['Date'] });
    later();
    await replayed(first);
    expect(standing()).toEqual([]);
  });

  it('locks out the thief and the victim alike', async () => {
    const first = await signIn();
    const honest = await h.refresh.execute(new RefreshSessionCommand(first, null));
    vi.useFakeTimers({ toFake: ['Date'] });
    later();

    await expect(h.refresh.execute(new RefreshSessionCommand(first, null))).rejects.toThrow();

    // The token the honest client is holding died with the rest of the family.
    await expect(
      h.refresh.execute(new RefreshSessionCommand(honest.refreshToken, null)),
    ).rejects.toThrow(InvalidRefreshTokenException);
  });

  /** Moments after: within the grace, on the server's clock. */
  const soon = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + ROTATION_GRACE_MS - 1_000);
  };
  const tokenOf = async (clear: string) => (await h.refreshTokens.findByTokenHash(h.tokenIssuer.hashToken(clear)))!;

  it('renews again a token rotated just now whose successor never served — from that successor, in the same session', async () => {
    const first = await signIn();
    const lost = await h.refresh.execute(new RefreshSessionCommand(first, null));
    soon();

    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const again = await h.refresh.execute(new RefreshSessionCommand(first, 'phone'));
    const [t0, t1, t2] = [await tokenOf(first), await tokenOf(lost.refreshToken), await tokenOf(again.refreshToken)];
    expect(t2).toMatchObject({ userId: t1.userId, sessionId: t1.sessionId, revokedAt: null });
    expect(t1).toMatchObject({ replacedBy: t2.id });
    expect(t1.isRevoked()).toBe(true);
    // The token presented stays as it was: revoked, pointing at its successor.
    expect(t0).toMatchObject({ replacedBy: t1.id });
    expect(h.refreshTokens.live('user-1').map((token) => token.id)).toEqual([t2.id]);
    // Said, by ids only — never a token.
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/renewed again within the grace: account user-1, session .*, from /));
    expect(warn.mock.calls.flat().join(' ')).not.toContain(first);
    warn.mockRestore();
  });

  it('ends every session when the successor already served', async () => {
    const first = await signIn();
    const served = await h.refresh.execute(new RefreshSessionCommand(first, null));
    await h.refresh.execute(new RefreshSessionCommand(served.refreshToken, null));
    soon();
    await expect(h.refresh.execute(new RefreshSessionCommand(first, null))).rejects.toThrow(InvalidRefreshTokenException);
    expect(h.refreshTokens.live('user-1')).toHaveLength(0);
  });

  /** The same token presented `times` times within its grace, every answer lost: the last one given back. */
  const reloaded = async (clear: string, times: number) => {
    let last;
    for (let time = 0; time < times; time += 1) {
      last = await h.refresh.execute(new RefreshSessionCommand(clear, null));
    }
    return last!;
  };

  it('keeps the session through two and three answers lost in a row — one token standing, the rest marked as renewed within the grace', async () => {
    for (const lost of [2, 3]) {
      vi.useRealTimers();
      const first = await signIn();
      await h.refresh.execute(new RefreshSessionCommand(first, null));
      soon();
      const kept = await reloaded(first, lost);
      const standing = h.refreshTokens.live('user-1');
      expect(standing.map((token) => token.id)).toEqual([(await tokenOf(kept.refreshToken)).id]);
      // The first rotation was the client's own: not within the grace; every renewal after it was.
      const chain = [...h.refreshTokens.rows.values()].filter((token) => token.sessionId === standing[0]!.sessionId && token.isRevoked());
      expect(chain.filter((token) => token.replacedInGrace)).toHaveLength(lost);
      expect((await tokenOf(first)).replacedInGrace).toBe(false);
      await h.refreshTokens.revokeAllForUser('user-1');
    }
  });

  it('refuses past three links with the same 401, and ends nothing', async () => {
    const first = await signIn();
    await h.refresh.execute(new RefreshSessionCommand(first, null));
    soon();
    // Three, as the security set it: written here, not read from the code.
    expect(MAX_GRACE_LINKS).toBe(3);
    const kept = await reloaded(first, 3);
    await expect(h.refresh.execute(new RefreshSessionCommand(first, null))).rejects.toThrow(InvalidRefreshTokenException);
    expect(h.refreshTokens.live('user-1').map((token) => token.id)).toEqual([(await tokenOf(kept.refreshToken)).id]);
  });

  it('ends every session when a link in the middle served the client itself', async () => {
    const first = await signIn();
    await h.refresh.execute(new RefreshSessionCommand(first, null));
    soon();
    const middle = await h.refresh.execute(new RefreshSessionCommand(first, null));
    // The client got this one, and used it: its replacement is not within the grace.
    await h.refresh.execute(new RefreshSessionCommand(middle.refreshToken, null));
    await expect(h.refresh.execute(new RefreshSessionCommand(first, null))).rejects.toThrow(InvalidRefreshTokenException);
    expect(h.refreshTokens.live('user-1')).toHaveLength(0);
  });

  it('ends its session when the token presented is past its own grace, its links still within theirs', async () => {
    const first = await signIn();
    await h.refresh.execute(new RefreshSessionCommand(first, null));
    soon();
    await reloaded(first, 2);
    // Past the first token's grace, by the server's clock — the later links were replaced moments ago.
    vi.setSystemTime((await tokenOf(first)).revokedAt!.getTime() + ROTATION_GRACE_MS + 1);
    await expect(h.refresh.execute(new RefreshSessionCommand(first, null))).rejects.toThrow(InvalidRefreshTokenException);
    expect(h.refreshTokens.live('user-1')).toHaveLength(0);
  });

  it('writes false on an ordinary rotation, and true only on a renewal on behalf of another token', async () => {
    const first = await signIn();
    const next = await h.refresh.execute(new RefreshSessionCommand(first, null));
    expect((await tokenOf(first)).replacedInGrace).toBe(false);
    soon();
    await h.refresh.execute(new RefreshSessionCommand(first, null));
    expect((await tokenOf(next.refreshToken)).replacedInGrace).toBe(true);
  });

  it('renews the successor itself within its own grace, and ends its session past it', async () => {
    const first = await signIn();
    const lost = await h.refresh.execute(new RefreshSessionCommand(first, null));
    soon();
    await h.refresh.execute(new RefreshSessionCommand(first, null));
    await expect(h.refresh.execute(new RefreshSessionCommand(lost.refreshToken, null))).resolves.toBeDefined();

    vi.setSystemTime(Date.now() + ROTATION_GRACE_MS + 1_000);
    await expect(h.refresh.execute(new RefreshSessionCommand(lost.refreshToken, null))).rejects.toThrow(InvalidRefreshTokenException);
    expect(h.refreshTokens.live('user-1')).toHaveLength(0);
  });

  it('answers the same 401, and ends nothing else, for a successor ended without serving, or another account’s', async () => {
    const kept = await signIn();
    const first = await signIn();
    const lost = await h.refresh.execute(new RefreshSessionCommand(first, null));
    await h.refreshTokens.revokeSession((await tokenOf(lost.refreshToken)).sessionId);
    soon();
    await expect(h.refresh.execute(new RefreshSessionCommand(first, null))).rejects.toThrow(InvalidRefreshTokenException);
    await expect(h.refresh.execute(new RefreshSessionCommand(kept, null))).resolves.toBeDefined();

    // A successor of another account — what a switch of company leaves: never carried over.
    vi.useRealTimers();
    const switched = await signIn();
    const t0 = await tokenOf(switched);
    const elsewhere = RefreshToken.issue({ id: 'elsewhere', userId: 'user-2', sessionId: t0.sessionId, tokenHash: 'h-elsewhere', expiresAt: new Date(Date.now() + 60_000) });
    await h.refreshTokens.replace(t0, elsewhere);
    soon();
    const writes = h.refreshTokens.writes.length;
    await expect(h.refresh.execute(new RefreshSessionCommand(switched, null))).rejects.toThrow(InvalidRefreshTokenException);
    expect(h.refreshTokens.writes).toHaveLength(writes);
    expect(h.refreshTokens.rows.get('elsewhere')?.isRevoked()).toBe(false);
    expect([...h.refreshTokens.rows.values()].filter((token) => token.userId === 'user-2')).toHaveLength(1);
  });

  it('renews nothing for a token expired, nor past the grace by a millisecond', async () => {
    const first = await signIn();
    await h.refresh.execute(new RefreshSessionCommand(first, null));
    const t0 = await tokenOf(first);
    await h.refreshTokens.save(RefreshToken.issue({ ...t0, expiresAt: new Date(Date.now() - 1), revokedAt: t0.revokedAt, replacedBy: t0.replacedBy }));
    await expect(h.refresh.execute(new RefreshSessionCommand(first, null))).rejects.toThrow(InvalidRefreshTokenException);
    expect(h.refreshTokens.live('user-1')).toHaveLength(1);

    const second = await signIn();
    await h.refresh.execute(new RefreshSessionCommand(second, null));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime((await tokenOf(second)).revokedAt!.getTime() + ROTATION_GRACE_MS);
    await expect(h.refresh.execute(new RefreshSessionCommand(second, null))).rejects.toThrow(InvalidRefreshTokenException);
    // Its session ended; the first one, only refused above, still stands.
    expect(h.refreshTokens.live('user-1').map((token) => token.sessionId)).toEqual([t0.sessionId]);
  });

  it('renews nothing for an account disabled meanwhile, along a chain of several links — and ends its sessions', async () => {
    const first = await signIn();
    await h.refresh.execute(new RefreshSessionCommand(first, null));
    soon();
    await reloaded(first, 2);
    h.users.rows.set('user-1', anAccount(h, { active: false }));
    const writes = h.refreshTokens.writes.length;
    await expect(h.refresh.execute(new RefreshSessionCommand(first, null))).rejects.toThrow(InvalidRefreshTokenException);
    expect(h.refreshTokens.writes).toHaveLength(writes);
    expect(h.refreshTokens.live('user-1')).toHaveLength(0);
  });

  it('renews nothing for an account disabled meanwhile — and ends its sessions', async () => {
    const first = await signIn();
    await h.refresh.execute(new RefreshSessionCommand(first, null));
    h.users.rows.set('user-1', anAccount(h, { active: false }));
    soon();
    await expect(h.refresh.execute(new RefreshSessionCommand(first, null))).rejects.toThrow(InvalidRefreshTokenException);
    expect(h.refreshTokens.live('user-1')).toHaveLength(0);
  });

  it('takes a token ended without a successor (signed out, « Mes appareils ») for what it is — over, not stolen', async () => {
    const kept = await signIn();
    const ended = await signIn();
    const stored = (await h.refreshTokens.findByTokenHash(h.tokenIssuer.hashToken(ended)))!;
    await h.refreshTokens.revokeSession(stored.sessionId);
    vi.useFakeTimers({ toFake: ['Date'] });
    later();

    await expect(h.refresh.execute(new RefreshSessionCommand(ended, null))).rejects.toThrow(InvalidRefreshTokenException);
    // The person's other session stands.
    await expect(h.refresh.execute(new RefreshSessionCommand(kept, null))).resolves.toBeDefined();
  });

  /**
   * An expired token is an ordinary end of session, not evidence of anything.
   * Revoking the family here would log people out for going on holiday.
   */
  it('does not treat mere expiry as a theft', async () => {
    anAccount(h);
    const live = await h.login.execute(
      new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, null),
    );
    await h.refreshTokens.save(
      RefreshToken.issue({
        id: 'stale',
        userId: 'user-1',
        tokenHash: h.tokenIssuer.hashToken('yesterday'),
        expiresAt: new Date(Date.now() - 1),
      }),
    );

    await expect(
      h.refresh.execute(new RefreshSessionCommand('yesterday', null)),
    ).rejects.toThrow(InvalidRefreshTokenException);

    // The session opened in another tab is untouched.
    await expect(
      h.refresh.execute(new RefreshSessionCommand(live.refreshToken, null)),
    ).resolves.toBeTruthy();
  });

  /**
   * The access guard is stateless, so a deactivated account keeps its rights
   * until its 5-minute token expires. Refresh is where that window closes —
   * and it must close for every device at once, not just the one asking.
   */
  it('closes every session when the account was deactivated mid-flight', async () => {
    const first = await signIn();
    const other = await h.login.execute(
      new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, 'phone'),
    );
    h.users.rows.set('user-1', anAccount(h, { active: false }));

    await expect(h.refresh.execute(new RefreshSessionCommand(first, null))).rejects.toThrow(
      InvalidRefreshTokenException,
    );

    expect(h.refreshTokens.live('user-1')).toHaveLength(0);
    await expect(
      h.refresh.execute(new RefreshSessionCommand(other.refreshToken, null)),
    ).rejects.toThrow(InvalidRefreshTokenException);
  });
});

describe('accepting an invitation', () => {
  let h: Harness;
  beforeEach(() => {
    h = setup();
  });

  function anInvitation(overrides: Partial<{ expiresAt: Date; acceptedAt: Date | null }> = {}) {
    anAccount(h, { passwordHash: null });
    const invitation = Invitation.issue({
      id: 'inv-1',
      userId: 'user-1',
      tokenHash: h.tokenIssuer.hashToken('welcome'),
      expiresAt: overrides.expiresAt ?? new Date(Date.now() + 600_000),
      acceptedAt: overrides.acceptedAt ?? null,
      invitedById: 'admin-1',
    });
    h.invitations.rows.set(invitation.id, invitation);
    return invitation;
  }

  it('sets the password, burns the link and signs the person straight in', async () => {
    anInvitation();

    const session = await h.accept.execute(
      new AcceptInvitationCommand('welcome', CODE, PASSWORD, 'Chrome'),
    );

    expect(session.accessToken).toBeTruthy();
    expect(h.users.rows.get('user-1')?.canAuthenticate()).toBe(true);
    expect(h.invitations.rows.get('inv-1')?.isUsable()).toBe(false);
    expect(h.refreshTokens.live('user-1')).toHaveLength(1);
  });

  it('refuses an invitation cancelled between the read and the write — and sets no password', async () => {
    anInvitation();
    // The cancellation lands after the handler read the invitation as usable.
    vi.spyOn(h.invitations, 'acceptWithPassword').mockImplementationOnce(async () => {
      h.invitations.rows.set('inv-1', h.invitations.rows.get('inv-1')!.accept());
      return false;
    });

    await expect(h.accept.execute(new AcceptInvitationCommand('welcome', CODE, PASSWORD, null))).rejects.toBeInstanceOf(
      InvalidInvitationException,
    );
    expect(h.users.rows.get('user-1')?.passwordHash).toBeNull();
    expect(h.refreshTokens.live('user-1')).toHaveLength(0);
  });

  it('takes a link once: a second acceptance of it is refused', async () => {
    anInvitation();
    await h.accept.execute(new AcceptInvitationCommand('welcome', CODE, PASSWORD, null));

    await expect(h.accept.execute(new AcceptInvitationCommand('welcome', CODE, 'An-Other-Pass-99!', null))).rejects.toBeInstanceOf(
      InvalidInvitationException,
    );
    expect(h.refreshTokens.live('user-1')).toHaveLength(1);
  });

  it('lets the new account sign in normally afterwards', async () => {
    anInvitation();
    await h.accept.execute(new AcceptInvitationCommand('welcome', CODE, PASSWORD, null));

    await expect(
      h.login.execute(new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, null)),
    ).resolves.toBeTruthy();
  });

  /**
   * Unknown, already used and expired all answer the same thing. Telling them
   * apart would turn the endpoint into an oracle for guessing tokens.
   */
  it.each([
    ['unknown', () => undefined],
    ['already used', () => anInvitation({ acceptedAt: new Date() })],
    ['expired', () => anInvitation({ expiresAt: new Date(Date.now() - 1) })],
  ])('gives the same answer for an %s link', async (_label, arrange) => {
    arrange();

    await expect(
      h.accept.execute(new AcceptInvitationCommand('welcome', CODE, PASSWORD, null)),
    ).rejects.toThrow(InvalidInvitationException);
  });

  it('refuses a link whose account was disabled before it was used', async () => {
    anInvitation();
    h.users.rows.set('user-1', anAccount(h, { passwordHash: null, active: false }));

    await expect(
      h.accept.execute(new AcceptInvitationCommand('welcome', CODE, PASSWORD, null)),
    ).rejects.toThrow(AccountDisabledException);
  });

  it('applies the password policy, listing every unmet rule at once', async () => {
    anInvitation();

    const error = await h.accept
      .execute(new AcceptInvitationCommand('welcome', CODE, 'short', null))
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(WeakPasswordException);
    expect((error as WeakPasswordException).fieldErrors?.length).toBeGreaterThan(1);
  });

  /**
   * The link is burned only once the password is in. Were it consumed first, an
   * invitee who mistypes their password would be locked out of an account they
   * never got to open — and the only way back would be an admin re-inviting.
   */
  it('leaves the link usable when the chosen password is rejected', async () => {
    anInvitation();

    await expect(
      h.accept.execute(new AcceptInvitationCommand('welcome', CODE, 'short', null)),
    ).rejects.toThrow(WeakPasswordException);

    expect(h.invitations.rows.get('inv-1')?.isUsable()).toBe(true);
    await expect(
      h.accept.execute(new AcceptInvitationCommand('welcome', CODE, PASSWORD, null)),
    ).resolves.toBeTruthy();
  });

  it('refuses a password built from the invitee own identity', async () => {
    anInvitation();

    await expect(
      h.accept.execute(new AcceptInvitationCommand('welcome', CODE, 'chef@chantier.fr1A!', null)),
    ).rejects.toThrow(WeakPasswordException);
  });

  it('cannot be replayed once it has worked', async () => {
    anInvitation();
    await h.accept.execute(new AcceptInvitationCommand('welcome', CODE, PASSWORD, null));

    await expect(
      h.accept.execute(new AcceptInvitationCommand('welcome', CODE, 'Another-Pass-99!', null)),
    ).rejects.toThrow(InvalidInvitationException);
  });
});

describe('accepting an invitation with the password one already has (PR 2b)', () => {
  let h: Harness;
  beforeEach(() => {
    h = setup();
  });

  /** A person who signs in elsewhere (a password), invited here: not joined yet. */
  function invitedWithAccount(overrides: Partial<{ active: boolean; passwordHash: string | null }> = {}) {
    const account = anAccount(h, overrides);
    h.users.rows.set(account.id, User.create({ ...account, joinedAt: null }));
    const invitation = Invitation.issue({
      id: 'inv-1',
      userId: account.id,
      tokenHash: h.tokenIssuer.hashToken('welcome'),
      expiresAt: new Date(Date.now() + 600_000),
      acceptedAt: null,
      invitedById: 'admin-1',
    });
    h.invitations.rows.set(invitation.id, invitation);
    return account;
  }
  const accept = (overrides: Partial<{ token: string; code: string; email: string; password: string }> = {}) =>
    h.acceptExisting.execute(
      new AcceptInvitationWithExistingAccountCommand(
        overrides.token ?? 'welcome',
        overrides.code ?? CODE,
        overrides.email ?? 'chef@chantier.fr',
        overrides.password ?? PASSWORD,
        'Chrome',
      ),
    );

  it('joins the account and signs in — the person’s password untouched', async () => {
    invitedWithAccount();

    await expect(accept({ email: ' Chef@Chantier.FR ' })).resolves.toMatchObject({ accessToken: expect.any(String) });
    expect(h.users.rows.get('user-1')).toMatchObject({ passwordHash: `hashed:${PASSWORD}` });
    expect(h.users.rows.get('user-1')?.joinedAt).not.toBeNull();
    expect(h.invitations.rows.get('inv-1')?.acceptedAt).not.toBeNull();
  });

  it('keeps the link usable after a wrong password', async () => {
    invitedWithAccount();

    await expect(accept({ password: 'not-the-one' })).rejects.toBeInstanceOf(InvalidCredentialsException);
    expect(h.invitations.rows.get('inv-1')?.acceptedAt).toBeNull();
    await expect(accept()).resolves.toBeDefined();
  });

  it.each([
    ['an unknown link', { token: 'nope' }],
    ['another address than the invitation’s', { email: 'someone@else.tn' }],
  ])('answers %s as any unusable link — after the cost of a verification', async (_label, overrides) => {
    invitedWithAccount();

    await expect(accept(overrides)).rejects.toBeInstanceOf(InvalidInvitationException);
    expect(h.hasher.simulateVerify).toHaveBeenCalledOnce();
    expect(h.invitations.rows.get('inv-1')?.acceptedAt).toBeNull();
  });

  it('answers a person with no password yet exactly as a wrong password — whoever holds the link learns nothing', async () => {
    invitedWithAccount({ passwordHash: null });

    // The inviting company holds the link: « no password » and « wrong password » must look alike.
    await expect(accept()).rejects.toBeInstanceOf(InvalidCredentialsException);
    expect(h.hasher.simulateVerify).toHaveBeenCalledOnce();
    expect(h.invitations.rows.get('inv-1')?.acceptedAt).toBeNull();
  });

  it('says « disabled » only to whoever knows the password, and spends nothing', async () => {
    invitedWithAccount({ active: false });

    await expect(accept({ password: 'not-the-one' })).rejects.toBeInstanceOf(InvalidCredentialsException);
    await expect(accept()).rejects.toBeInstanceOf(AccountDisabledException);
    expect(h.invitations.rows.get('inv-1')?.acceptedAt).toBeNull();
  });
});

describe('switching to another of one’s accounts (PR 2b)', () => {
  let h: Harness;
  beforeEach(() => {
    h = setup();
  });

  /** A person signed in at A, with an account at B — and the session's refresh token at A. */
  async function twoCompanies(atB: Partial<{ active: boolean; joinedAt: Date | null }> = {}) {
    const a = anAccount(h);
    const b = User.create({ ...a, id: 'user-at-b', organizationId: 'org-b', joinedAt: new Date('2026-11-02'), ...atB });
    h.users.rows.set(b.id, b);
    const session = await h.login.execute(new LoginCommand({ email: a.email, password: PASSWORD }, null));
    return { a, b, refreshToken: session.refreshToken };
  }

  it('lists the person’s usable accounts, this one marked', async () => {
    await twoCompanies();

    await expect(h.myAccounts.execute(new GetMyAccountsQuery('user-1'))).resolves.toEqual([
      expect.objectContaining({ accountId: 'user-1', current: true }),
      expect.objectContaining({ accountId: 'user-at-b', organizationId: 'org-b', current: false }),
    ]);
  });

  it('moves the session: a new one at B, the one at A revoked — never two live', async () => {
    const { refreshToken } = await twoCompanies();

    const session = await h.switchAccount.execute(new SwitchAccountCommand('user-1', 'user-at-b', refreshToken, null));

    expect(session.user.id).toBe('user-at-b');
    expect(h.refreshTokens.live('user-1')).toHaveLength(0);
    expect(h.refreshTokens.live('user-at-b')).toHaveLength(1);
  });

  it.each([
    ['unknown', 'nope', {}],
    ['deactivated', 'user-at-b', { active: false }],
    ['not joined yet', 'user-at-b', { joinedAt: null }],
    ['the current one', 'user-1', {}],
  ])('answers 404 for an account that is %s — and keeps the session', async (_label, target, atB) => {
    const { refreshToken } = await twoCompanies(atB);

    await expect(h.switchAccount.execute(new SwitchAccountCommand('user-1', target, refreshToken, null))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
    expect(h.refreshTokens.live('user-1')).toHaveLength(1);
  });

  it('answers 404 for another person’s account', async () => {
    const { refreshToken } = await twoCompanies();
    h.users.rows.set('stranger', User.create({ ...anAccount(h, { email: 'x@y.tn' }), id: 'stranger', personId: 'other', joinedAt: new Date() }));

    await expect(h.switchAccount.execute(new SwitchAccountCommand('user-1', 'stranger', refreshToken, null))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });

  it('refuses a refresh token that is not this session’s, or already used', async () => {
    const { refreshToken } = await twoCompanies();
    await h.switchAccount.execute(new SwitchAccountCommand('user-1', 'user-at-b', refreshToken, null));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + ROTATION_GRACE_MS + 1_000);

    // Used once already, as on /auth/refresh: what it opened was never presented — that session alone ends, in both companies.
    await h.login.execute(new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, null));
    expect([h.refreshTokens.live('user-1').length, h.refreshTokens.live('user-at-b').length]).toEqual([1, 1]);
    await expect(h.switchAccount.execute(new SwitchAccountCommand('user-1', 'user-at-b', refreshToken, null))).rejects.toBeInstanceOf(
      InvalidRefreshTokenException,
    );
    expect([h.refreshTokens.live('user-1').length, h.refreshTokens.live('user-at-b').length]).toEqual([1, 0]);
    await expect(h.switchAccount.execute(new SwitchAccountCommand('user-1', 'user-at-b', 'forged', null))).rejects.toBeInstanceOf(
      InvalidRefreshTokenException,
    );
    vi.useRealTimers();
  });

  it('ends every session, in both companies, when the one it opened was presented since — and nothing just after the switch', async () => {
    const { refreshToken } = await twoCompanies();
    await h.login.execute(new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, null));
    const switched = await h.switchAccount.execute(new SwitchAccountCommand('user-1', 'user-at-b', refreshToken, null));
    const again = () =>
      expect(h.switchAccount.execute(new SwitchAccountCommand('user-1', 'user-at-b', refreshToken, null))).rejects.toBeInstanceOf(InvalidRefreshTokenException);
    const live = () => [h.refreshTokens.live('user-1').length, h.refreshTokens.live('user-at-b').length];
    await again();
    expect(live()).toEqual([1, 1]);
    await h.refresh.execute(new RefreshSessionCommand(switched.refreshToken, null));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + ROTATION_GRACE_MS + 1_000);
    await again();
    expect(live()).toEqual([0, 0]);
    vi.useRealTimers();
  });
});

describe('a session request sent again with its attempt', () => {
  let h: Harness;
  const N1 = 'a'.repeat(64);
  const N2 = 'b'.repeat(64);
  const AT_A = 'user-1';
  const AT_B = 'user-at-b';

  beforeEach(() => {
    h = setup();
    const a = User.create({ ...anAccount(h), joinedAt: new Date('2026-11-01') });
    h.users.rows.set(a.id, a);
    h.users.rows.set(AT_B, User.create({ ...a, id: AT_B, organizationId: 'org-b' }));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const signIn = async () => (await h.login.execute(new LoginCommand({ email: 'chef@chantier.fr', password: PASSWORD }, null))).refreshToken;
  const renew = (token: string, attempt: string | null = N1) => h.refresh.execute(new RefreshSessionCommand(token, null, attempt));
  const switchTo = (token: string, attempt: string | null = N1, target = AT_B, from = AT_A) => h.switchAccount.execute(new SwitchAccountCommand(from, target, token, null, attempt));
  const refused = (sent: Promise<unknown>) => expect(sent).rejects.toBeInstanceOf(InvalidRefreshTokenException);
  const live = () => h.refreshTokens.live(AT_A).length + h.refreshTokens.live(AT_B).length;
  const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

  it.each([
    ['a renewal', renew, AT_A],
    ['a switch of company', switchTo, AT_B],
  ])('gives the same token again for %s, days later, writing nothing — the account as it is now', async (_label, send, arrival) => {
    const first = await signIn();
    const lost = await send(first);
    const rows = structuredClone([...h.refreshTokens.rows.values()]);
    // The fake's tokens last a minute: the standing one is made to last.
    const [standing] = h.refreshTokens.live(arrival);
    h.refreshTokens.rows.set(standing!.id, RefreshToken.issue({ ...standing!, expiresAt: new Date(Date.now() + 30 * 86_400_000) }));
    const { expiresAt } = h.refreshTokens.rows.get(standing!.id)!;
    h.users.rows.set(arrival, User.create({ ...h.users.rows.get(arrival)!, role: UserRole.WORKER }));

    for (const wait of [1_000, 60_000, 6 * 86_400_000]) {
      later(wait);
      const again = await send(first);
      expect(again.refreshToken).toBe(lost.refreshToken);
      expect(again.user).toMatchObject({ id: arrival, role: UserRole.WORKER });
    }
    expect(h.refreshTokens.rows.size).toBe(rows.length);
    expect(h.refreshTokens.rows.get(standing!.id)).toMatchObject({ expiresAt, revokedAt: null });
  });

  it('gives nothing again after seven days: that session alone ends', async () => {
    const other = await signIn();
    const first = await signIn();
    await renew(first);
    const [standing] = h.refreshTokens.live(AT_A).slice(-1);
    const replacedAt = Date.now();
    h.refreshTokens.rows.set(standing!.id, RefreshToken.issue({ ...standing!, expiresAt: new Date(replacedAt + 30 * 86_400_000) }));
    const kept = (await h.refreshTokens.findByTokenHash(h.tokenIssuer.hashToken(other)))!;
    h.refreshTokens.rows.set(kept.id, RefreshToken.issue({ ...kept, expiresAt: new Date(replacedAt + 30 * 86_400_000) }));
    vi.setSystemTime(replacedAt + ANSWER_AGAIN_MS - 1);
    await renew(first);
    vi.setSystemTime(replacedAt + ANSWER_AGAIN_MS);
    await refused(renew(first));
    expect(h.refreshTokens.live(AT_A).map((token) => token.id)).toEqual([kept.id]);
  });

  it('gives the web’s again until its own time has passed, then that session alone ends', async () => {
    expect(WEB_ANSWER_AGAIN_MS).toBe(120_000);
    const web = `b${N1}`;
    const other = await signIn();
    const first = await signIn();
    const replacedAt = Date.now();
    const lost = await renew(first, web);
    // The fake's tokens last a minute: those standing are made to last.
    for (const row of h.refreshTokens.live(AT_A)) {
      h.refreshTokens.rows.set(row.id, RefreshToken.issue({ ...row, expiresAt: new Date(replacedAt + 86_400_000) }));
    }
    const kept = (await h.refreshTokens.findByTokenHash(h.tokenIssuer.hashToken(other)))!;
    vi.setSystemTime(replacedAt + WEB_ANSWER_AGAIN_MS - 1);
    expect((await renew(first, web)).refreshToken).toBe(lost.refreshToken);
    expect(h.refreshTokens.live(AT_A)).toHaveLength(2);
    vi.setSystemTime(replacedAt + WEB_ANSWER_AGAIN_MS);
    await refused(renew(first, web));
    expect(h.refreshTokens.live(AT_A).map((token) => token.id)).toEqual([kept.id]);
  });

  it('gives nothing again once the token it would give has expired', async () => {
    const first = await signIn();
    await renew(first);
    later(61_000);
    await refused(renew(first));
  });

  it('gives nothing again for an account disabled since, and ends its sessions', async () => {
    const first = await signIn();
    await renew(first);
    h.users.rows.set(AT_A, User.create({ ...h.users.rows.get(AT_A)!, active: false }));
    await refused(renew(first));
    expect(h.refreshTokens.live(AT_A)).toHaveLength(0);
  });

  it.each([
    ['another attempt', (first: string) => renew(first, N2)],
    ['a switch', (first: string) => switchTo(first)],
    ['a switch to its own account', (first: string) => switchTo(first, N1, AT_A)],
  ])('ends that session at once, the others standing, for a renewed token presented with %s', async (_label, send) => {
    await signIn();
    const first = await signIn();
    const given = await renew(first);
    await refused(send(first));
    expect(live()).toBe(1);
    await refused(renew(given.refreshToken, null));
  });

  it.each([
    ['another attempt', (first: string) => switchTo(first, N2)],
    ['another arrival', (first: string) => switchTo(first, N1, AT_A)],
    ['a renewal', (first: string) => renew(first)],
  ])('ends that session at once, in both companies, for a switched token presented with %s', async (_label, send) => {
    await signIn();
    const first = await signIn();
    await switchTo(first);
    await refused(send(first));
    expect([h.refreshTokens.live(AT_A).length, h.refreshTokens.live(AT_B).length]).toEqual([1, 0]);
  });

  it('never gives the token of a rotation made without an attempt', async () => {
    const first = await signIn();
    await renew(first, null);
    await refused(renew(first));
    expect(live()).toBe(0);
  });

  it('answers nothing more, and ends nothing, for a switched token presented by another account', async () => {
    const first = await signIn();
    await switchTo(first);
    await refused(switchTo(first, N1, AT_B, AT_B));
    expect(h.refreshTokens.live(AT_B)).toHaveLength(1);
  });

  it('the token renewed meanwhile without an attempt: that session ends, the others stand; every one, once the last was presented', async () => {
    for (const presented of [false, true]) {
      h.refreshTokens.rows.clear();
      await signIn();
      const first = await signIn();
      await renew(first);
      const second = await renew(first, null);
      if (presented) {
        await renew(second.refreshToken, null);
      }
      await refused(renew(first));
      expect([presented, live()]).toEqual([presented, presented ? 0 : 1]);
    }
  });

  it('a switch is a 403 or a 404 only while its token stands: once replaced, a 401 whatever else is wrong', async () => {
    const b = h.users.rows.get(AT_B)!;
    const a = h.users.rows.get(AT_A)!;
    const disable = (user: User, active = false) => h.users.rows.set(user.id, User.create({ ...user, active }));

    const standing = await signIn();
    disable(b);
    await expect(switchTo(standing)).rejects.toBeInstanceOf(ResourceNotFoundException);
    disable(b, true);
    disable(a);
    await expect(switchTo(standing)).rejects.toBeInstanceOf(AccountDisabledException);
    disable(a, true);
    expect((await h.refreshTokens.findByTokenHash(h.tokenIssuer.hashToken(standing)))!.isUsable()).toBe(true);

    // The account left, disabled since: nothing is given, nor ended.
    await switchTo(standing);
    disable(a);
    for (const attempt of [N1, N2, null]) {
      await refused(switchTo(standing, attempt));
    }
    expect(h.refreshTokens.live(AT_B)).toHaveLength(1);
    disable(a, true);
    // The account arrived in, disabled since.
    disable(b);
    await refused(switchTo(standing, null));
    await refused(switchTo(standing));
    expect(h.refreshTokens.live(AT_B)).toHaveLength(0);
  });

  it('only ends with a 401 a session signed out since', async () => {
    await signIn();
    const first = await signIn();
    await renew(first);
    const { sessionId } = (await h.refreshTokens.findByTokenHash(h.tokenIssuer.hashToken(first)))!;
    await h.refreshTokens.revokeSession(sessionId);
    await refused(renew(first));
    expect(live()).toBe(1);
  });
});

describe('the code sent to the invited address (#126)', () => {
  let h: Harness;
  beforeEach(() => {
    h = setup();
    anAccount(h, { passwordHash: null });
    h.invitations.rows.set(
      'inv-1',
      Invitation.issue({
        id: 'inv-1',
        userId: 'user-1',
        tokenHash: h.tokenIssuer.hashToken('welcome'),
        expiresAt: new Date(Date.now() + 600_000),
        acceptedAt: null,
        invitedById: 'admin-1',
      }),
    );
  });

  it('accepts nothing with the link alone — a wrong code is refused, before any password, and the link stays', async () => {
    await expect(h.accept.execute(new AcceptInvitationCommand('welcome', '000000', PASSWORD, null))).rejects.toBeInstanceOf(
      InvalidInvitationCodeException,
    );
    expect(h.invitations.rows.get('inv-1')?.acceptedAt).toBeNull();
    expect(h.users.rows.get('user-1')?.passwordHash).toBeNull();

    await expect(h.accept.execute(new AcceptInvitationCommand('welcome', CODE, PASSWORD, null))).resolves.toBeDefined();
  });

  it('spends the code after 5 wrong tries: then even the right one is refused — ask for a new one', async () => {
    for (let i = 0; i < 5; i += 1) {
      await expect(h.accept.execute(new AcceptInvitationCommand('welcome', '000000', PASSWORD, null))).rejects.toBeInstanceOf(
        InvalidInvitationCodeException,
      );
    }
    await expect(h.accept.execute(new AcceptInvitationCommand('welcome', CODE, PASSWORD, null))).rejects.toBeInstanceOf(
      InvalidInvitationCodeException,
    );
  });

  it('does not count a right code against its tries when what fails is the password', async () => {
    for (let i = 0; i < 6; i += 1) {
      await expect(h.accept.execute(new AcceptInvitationCommand('welcome', CODE, 'short', null))).rejects.toBeInstanceOf(
        WeakPasswordException,
      );
    }
    await expect(h.accept.execute(new AcceptInvitationCommand('welcome', CODE, PASSWORD, null))).resolves.toBeDefined();
  });
});
