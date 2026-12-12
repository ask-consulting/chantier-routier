import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { HSE_ERRORS, HSE_LIMITS, HseEventKind, HseSeverity, Permission, type IAccessGrant, type ICreateHseAction } from '@chantia/shared';
import type { AccountDirectory } from '@shared/accounts/account-directory.port';
import type { AccountNames } from '@shared/accounts/account-names.port';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  AddHseActionCommand,
  AddHseActionHandler,
  CloseHseEventCommand,
  CloseHseEventHandler,
  FinishHseActionCommand,
  FinishHseActionHandler,
  GetHseOwnersHandler,
  GetHseOwnersQuery,
  WithdrawHseActionCommand,
  WithdrawHseActionHandler,
} from './application/hse-action.handlers';
import { type HseCaller, hseEventViews } from './application/hse.handlers';
import type { HseActionPort, HseActionRow, HseFollowUp } from './domain/hse-action.port';
import { HseEventRefusedException, HseFollowUpRefusedException, HseReasonRefusedException, HseRequestIdTakenException, HseStaleException } from './domain/hse.exceptions';
import type { HseEventRow } from './domain/hse.port';

const SITE = 'site-1';
// 23:30 in UTC on the 11th: the 12th already on the site.
const NOW = new Date('2026-12-11T23:30:00Z');
const grant = (...permissions: Permission[]): IAccessGrant => ({ accesses: [{ permissions, allWorksites: false, worksiteIds: [SITE] }] as never });
const caller = (id: string, ...permissions: Permission[]): HseCaller => ({ id, external: false, grant: grant(...permissions) });
const BOSS = caller('boss', Permission.HSE_MANAGE, Permission.HSE_READ);
const CHIEF = caller('chief', Permission.HSE_MANAGE, Permission.HSE_READ);

const action = (over: Partial<HseActionRow> = {}): HseActionRow => ({
  id: 'a-1',
  requestId: 'k-1',
  text: 'Poser un garde-corps',
  dueOn: '2026-12-20',
  ownerId: 'owner',
  createdById: 'boss',
  doneAt: null,
  doneById: null,
  withdrawnAt: null,
  withdrawnById: null,
  withdrawReason: null,
  ...over,
});
const DONE = { doneAt: NOW, doneById: 'boss' };
const WITHDRAWN = { withdrawnAt: NOW, withdrawnById: 'boss', withdrawReason: 'Doublon' };
const CANCELLED = { cancelledAt: NOW, cancelledById: 'boss', cancelReason: 'Erreur' };
const CLOSING = { at: NOW, byId: 'boss', reason: 'Rien à faire' };

const row = (over: Partial<HseEventRow> = {}): HseEventRow => ({
  id: 'e-1',
  worksiteId: SITE,
  requestId: 'r-1',
  kind: HseEventKind.ACCIDENT,
  severity: HseSeverity.MEDICAL,
  occurredAt: NOW,
  taskId: null,
  place: null,
  description: 'Chute',
  immediateActions: null,
  reportedById: 'foreman',
  reportedAt: NOW,
  cancelledAt: null,
  cancelledById: null,
  cancelReason: null,
  updatedAt: NOW,
  version: 1,
  victims: [],
  photoIds: [],
  corrections: [],
  actions: [],
  closing: null,
  ...over,
});

/** The report as given, locked: what the decision says to write is what is looked at. */
function port(event: HseEventRow | null, usedOn: string | null = null) {
  const decided: (HseFollowUp | null)[] = [];
  const actions: HseActionPort = {
    eventOfRequest: vi.fn(async () => usedOn),
    accountsOn: vi.fn(async () => ['owner', 'boss']),
    follow: vi.fn(async (_on, decide) => {
      if (!event) {
        return null;
      }
      const said = decide(event);
      decided.push(said);
      return { event, written: said !== null };
    }),
  };
  return { actions, decided };
}
const names: AccountNames = { names: vi.fn(async (ids: readonly string[]) => ids.map((id) => ({ id, firstName: id, lastName: '' }))) };
const accounts: AccountDirectory = { activeNames: vi.fn(async (ids: readonly string[]) => ids.map((id) => ({ id, firstName: id, lastName: '' }))) };

type Port = ReturnType<typeof port>;
const said: ICreateHseAction = { requestId: 'k-1', text: 'Poser un garde-corps', dueOn: '2026-12-20', ownerId: 'owner' };
const add = (on: Port, data: Partial<ICreateHseAction> = {}, who = BOSS) => new AddHseActionHandler(on.actions, names, accounts).execute(new AddHseActionCommand('org', who, SITE, 'e-1', { ...said, ...data }, NOW));
const done = (on: Port, who = BOSS, id = 'a-1') => new FinishHseActionHandler(on.actions, names).execute(new FinishHseActionCommand('org', who, SITE, 'e-1', id));
const withdraw = (on: Port, reason = 'Doublon', who = BOSS, id = 'a-1') => new WithdrawHseActionHandler(on.actions, names).execute(new WithdrawHseActionCommand('org', who, SITE, 'e-1', id, reason));
const close = (on: Port, reason = 'Rien à faire', who = BOSS) => new CloseHseEventHandler(on.actions, names).execute(new CloseHseEventCommand('org', who, SITE, 'e-1', reason));

const refusal = async (asked: Promise<unknown>, kind: new (...args: never[]) => Error) => {
  const error = await asked.then(() => null, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(kind);
  return (error as unknown as { fieldErrors: { field: string; code: string; params?: object }[] }).fieldErrors.map(({ field, code, params }) => [field, code, ...(params ? [params] : [])]);
};

describe('what is decided after a safety report', () => {
  it('asks for both rights on this worksite, and never from an outside party', async () => {
    for (const who of [caller('x', Permission.HSE_MANAGE), caller('x', Permission.HSE_READ), { ...BOSS, external: true }]) {
      const on = port(row({ actions: [action()] }));
      for (const asked of [add(on, {}, who), done(on, who), withdraw(on, 'x', who), close(on, 'x', who), new GetHseOwnersHandler(on.actions, accounts).execute(new GetHseOwnersQuery(who, SITE))]) {
        await expect(asked).rejects.toBeInstanceOf(ForbiddenException);
      }
      expect(on.actions.follow).not.toHaveBeenCalled();
      expect(on.actions.accountsOn).not.toHaveBeenCalled();
    }
  });

  it('answers 404 for a report that is not of this worksite, and for an action of another report', async () => {
    const gone = port(null);
    for (const asked of [add(gone), done(gone), withdraw(gone), close(gone)]) {
      await expect(asked).rejects.toBeInstanceOf(ResourceNotFoundException);
    }
    // Before anything else said of it: cancelled, it is still unknown.
    const on = port(row({ actions: [action()], ...CANCELLED }));
    await expect(done(on, BOSS, 'a-2')).rejects.toBeInstanceOf(ResourceNotFoundException);
    await expect(withdraw(on, '', BOSS, 'a-2')).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('adds an action, its text trimmed, with nobody and no day when none is said', async () => {
    const on = port(row());
    expect(await add(on, { text: ' Ranger \n', ownerId: undefined, dueOn: undefined })).toMatchObject({ replayed: false });
    expect(on.decided).toEqual([{ kind: 'add', action: { requestId: 'k-1', text: 'Ranger', ownerId: null, dueOn: null } }]);
    expect(on.actions.accountsOn).not.toHaveBeenCalled();
  });

  it('refuses a text that says nothing or too much, a day past on the site, and someone who is not on the worksite', async () => {
    const refused = (data: Partial<ICreateHseAction>) => refusal(add(port(row()), data), HseEventRefusedException);
    expect(await refused({ text: ' \n ' })).toEqual([['text', HSE_ERRORS.actionTextRequired]]);
    expect(await refused({ text: 'x'.repeat(HSE_LIMITS.actionTextMax + 1) })).toEqual([['text', HSE_ERRORS.invalid]]);
    expect(await refused({ dueOn: '2026-12-11' })).toEqual([['dueOn', HSE_ERRORS.dueInPast]]);
    expect(await refused({ dueOn: '2026-02-30', ownerId: 'stranger' })).toEqual([['dueOn', HSE_ERRORS.invalid], ['ownerId', HSE_ERRORS.ownerNotOnWorksite]]);
    const today = port(row());
    await add(today, { dueOn: '2026-12-12', text: 'x'.repeat(HSE_LIMITS.actionTextMax) });
    expect(today.decided).toHaveLength(1);
  });

  it('takes no more than the most a report may hold, the withdrawn ones counted', async () => {
    const full = Array.from({ length: HSE_LIMITS.actionsMax }, (_, i) => action({ id: `a-${i}`, requestId: `q-${i}`, ...WITHDRAWN }));
    expect(await refusal(add(port(row({ actions: full }))), HseFollowUpRefusedException)).toEqual([['eventId', HSE_ERRORS.tooManyActions, { max: HSE_LIMITS.actionsMax }]]);
    const room = port(row({ actions: full.slice(1) }));
    await add(room);
    expect(room.decided).toEqual([expect.objectContaining({ kind: 'add' })]);
  });

  it('gives back the report under a key sent again by the same person, before any rule; 409 for any other case', async () => {
    // Its day passed since, its owner gone, the report cancelled: an answer lost all the same.
    const late = port(row({ actions: [action({ dueOn: '2026-12-01', ownerId: 'gone', ...DONE })], ...CANCELLED }), 'e-1');
    expect(await add(late, { dueOn: '2026-12-01', ownerId: 'gone' })).toMatchObject({ id: 'e-1', replayed: true });
    expect(late.decided).toEqual([null]);

    for (const [data, who] of [[{}, CHIEF], [{ text: 'Autre' }, BOSS], [{ dueOn: null }, BOSS], [{ ownerId: null }, BOSS]] as const) {
      await expect(add(port(row({ actions: [action()] }), 'e-1'), data, who)).rejects.toBeInstanceOf(HseRequestIdTakenException);
    }
    await expect(add(port(row(), 'e-2'))).rejects.toBeInstanceOf(HseRequestIdTakenException);
  });

  it('marks an action done once: again by the same person, nothing; by another, or withdrawn, 409', async () => {
    const on = port(row({ actions: [action()] }));
    await done(on);
    const again = port(row({ actions: [action(DONE)], ...CANCELLED }));
    await done(again);
    expect([on.decided, again.decided]).toEqual([[{ kind: 'done', actionId: 'a-1' }], [null]]);
    expect(await refusal(done(port(row({ actions: [action(DONE)] })), CHIEF), HseFollowUpRefusedException)).toEqual([['actionId', HSE_ERRORS.actionAlreadyDone]]);
    expect(await refusal(done(port(row({ actions: [action(WITHDRAWN)] }))), HseFollowUpRefusedException)).toEqual([['actionId', HSE_ERRORS.actionWithdrawn]]);
  });

  it('withdraws an action not done, with why: again with the same reason, nothing; any other case, 409', async () => {
    const on = port(row({ actions: [action()] }));
    await withdraw(on, ' Doublon ');
    const again = port(row({ actions: [action(WITHDRAWN)], ...CANCELLED }));
    await withdraw(again, 'Doublon ');
    expect([on.decided, again.decided]).toEqual([[{ kind: 'withdraw', actionId: 'a-1', reason: 'Doublon' }], [null]]);
    expect(await refusal(withdraw(port(row({ actions: [action()] })), ' '), HseReasonRefusedException)).toEqual([['reason', HSE_ERRORS.reasonRequired]]);
    expect(await refusal(withdraw(port(row({ actions: [action()] })), 'x'.repeat(HSE_LIMITS.reasonMax + 1)), HseReasonRefusedException)).toEqual([['reason', HSE_ERRORS.reasonTooLong, { max: HSE_LIMITS.reasonMax }]]);
    expect(await refusal(withdraw(port(row({ actions: [action(DONE)] }))), HseFollowUpRefusedException)).toEqual([['actionId', HSE_ERRORS.actionAlreadyDone]]);
    for (const [reason, who] of [['Autre', BOSS], ['Doublon', CHIEF]] as const) {
      expect(await refusal(withdraw(port(row({ actions: [action(WITHDRAWN)] })), reason, who), HseFollowUpRefusedException)).toEqual([['actionId', HSE_ERRORS.actionWithdrawn]]);
    }
  });

  it('closes an accident with no action that counts, with why, once', async () => {
    const on = port(row({ actions: [action(WITHDRAWN)] }));
    await close(on, ' Rien à faire ');
    const again = port(row({ closing: CLOSING, actions: [action()], ...CANCELLED }));
    await close(again);
    expect([on.decided, again.decided]).toEqual([[{ kind: 'close', reason: 'Rien à faire' }], [null]]);
    expect(await refusal(close(port(row()), ''), HseReasonRefusedException)).toEqual([['reason', HSE_ERRORS.reasonRequired]]);
    const never = [row({ kind: HseEventKind.NEAR_MISS, severity: null }), row({ actions: [action()] }), row({ actions: [action(DONE)] })];
    for (const event of never) {
      expect(await refusal(close(port(event)), HseFollowUpRefusedException)).toEqual([['eventId', HSE_ERRORS.notClosable]]);
    }
    for (const [reason, who] of [['Autre', BOSS], ['Rien à faire', CHIEF]] as const) {
      expect(await refusal(close(port(row({ closing: CLOSING })), reason, who), HseFollowUpRefusedException)).toEqual([['eventId', HSE_ERRORS.notClosable]]);
    }
  });

  it.each([
    ['cancelled', CANCELLED],
    ['anonymised', { description: null }],
  ])('answers stale on a %s report, before the rules of what is asked', async (_, over) => {
    const on = port(row({ actions: [action()], ...over }));
    for (const asked of [add(on, { requestId: 'k-2', text: '' }), done(on), withdraw(on, ''), close(on, '')]) {
      await expect(asked).rejects.toBeInstanceOf(HseStaleException);
    }
    expect(on.decided).toEqual([]);
  });

  it('reads what was decided: who by name, and the words of the office under hse:read only', async () => {
    const event = row({ actions: [action(DONE), action({ id: 'a-2', ...WITHDRAWN })], closing: CLOSING });
    const [full] = await hseEventViews(names, [event], 'all');
    expect(full).toMatchObject({
      state: 'closed',
      closing: { at: NOW.toISOString(), byLabel: 'boss', reason: 'Rien à faire' },
      actions: [
        { id: 'a-1', text: 'Poser un garde-corps', dueOn: '2026-12-20', ownerLabel: 'owner', doneAt: NOW.toISOString(), doneByLabel: 'boss', withdrawn: null },
        { id: 'a-2', doneAt: null, doneByLabel: null, withdrawn: { at: NOW.toISOString(), byLabel: 'boss', reason: 'Doublon' } },
      ],
    });
    const [own] = await hseEventViews(names, [event], 'own');
    expect(own).toMatchObject({ closing: { byLabel: 'boss', reason: null }, actions: [{ text: null, ownerLabel: 'owner', dueOn: '2026-12-20' }, { text: null, withdrawn: { reason: null } }] });
    expect(JSON.stringify(own)).not.toMatch(/garde-corps|Doublon|Rien à faire/);
    const [open] = await hseEventViews(names, [row({ closing: CLOSING, actions: [action()] })], 'all');
    expect(open!.state).toBe('open');
  });

  it('lists who may take an action by name, the company’s own only, and asks the directory nothing for nobody', async () => {
    const { actions } = port(row());
    expect(await new GetHseOwnersHandler(actions, accounts).execute(new GetHseOwnersQuery(BOSS, SITE))).toEqual([{ id: 'owner', label: 'owner' }, { id: 'boss', label: 'boss' }]);
    expect(accounts.activeNames).toHaveBeenLastCalledWith(['owner', 'boss'], { staffOnly: true });
    const asked = vi.mocked(accounts.activeNames).mock.calls.length;
    vi.mocked(actions.accountsOn).mockResolvedValueOnce([]);
    expect(await new GetHseOwnersHandler(actions, accounts).execute(new GetHseOwnersQuery(BOSS, SITE))).toEqual([]);
    expect(accounts.activeNames).toHaveBeenCalledTimes(asked);
  });
});
