import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ICompletionEvent, PLAN_EDIT_ERRORS, PROGRESS_ERRORS } from '@chantia/shared';
import type { AccountDirectory } from '@shared/accounts/account-directory.port';
import { digestOf } from '@shared/digest/request-digest';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { BoxRefusedException } from '../domain/completion.exceptions';
import { CompletionClientIdClash, CompletionPort } from '../domain/completion.port';
import { EnterTaskPercentageCommand, EnterTaskPercentageHandler, ListCompletionsHandler, ListCompletionsQuery, MarkTaskDoneCommand, MarkTaskDoneHandler, ReopenTaskCommand, ReopenTaskHandler } from './completion.handlers';

const EVENT: ICompletionEvent = { id: 'e1', kind: 'done', at: '2026-12-07T09:00:00.000Z', byLabel: 'Ali B.', reason: null };
const codesOf = async (promise: Promise<unknown>) => {
  const error = (await promise.catch((caught: unknown) => caught)) as { kind?: string; fieldErrors?: { field: string; code: string; params?: object }[] };
  return { kind: error.kind, errors: (error.fieldErrors ?? []).map(({ field, code, params }) => ({ field, code, ...(params ? { params } : {}) })) };
};

/** The rules of the box, its port given — the real locks and keys in task-completions-http.int. */
describe('the box « done », its handlers', () => {
  const port = { findByClientId: vi.fn(), markDone: vi.fn(), reopen: vi.fn(), enterPercentage: vi.fn(), list: vi.fn() };
  const accounts = { activeNames: vi.fn() };
  const mark = new MarkTaskDoneHandler(port as unknown as CompletionPort, accounts as unknown as AccountDirectory);
  const reopen = new ReopenTaskHandler(port as unknown as CompletionPort, accounts as unknown as AccountDirectory);
  const marking = (basedOn: string | null = null) => new MarkTaskDoneCommand('o', 't', 'u', 'k', basedOn);

  beforeEach(() => {
    vi.resetAllMocks();
    accounts.activeNames.mockResolvedValue([{ id: 'u', firstName: 'Ali', lastName: 'B.' }]);
    port.findByClientId.mockResolvedValue(null);
  });

  it('marks under the author’s name, keyed by the task and basedOn; 201 when new, 200 when done already on it', async () => {
    port.markDone.mockResolvedValueOnce({ kind: 'written', event: EVENT }).mockResolvedValueOnce({ kind: 'already', event: EVENT });
    expect(await mark.execute(marking())).toEqual({ event: EVENT, replayed: false });
    expect(port.markDone).toHaveBeenCalledWith({ id: 't', organizationId: 'o' }, { id: 'u', label: 'Ali B.' }, null, { clientId: 'k', digest: digestOf({ taskId: 't', basedOn: null }) });
    expect(await mark.execute(marking('e1'))).toEqual({ event: EVENT, replayed: true });
  });

  it('answers a replay before anything else, and refuses the key taken by another mark', async () => {
    const keyed = { event: EVENT, taskId: 't', authorId: 'u', requestDigest: digestOf({ taskId: 't', basedOn: null }) };
    port.findByClientId.mockResolvedValue(keyed);
    expect(await mark.execute(marking())).toEqual({ event: EVENT, replayed: true });
    expect(port.markDone).not.toHaveBeenCalled();
    expect(accounts.activeNames).not.toHaveBeenCalled();
    for (const other of [{ taskId: 'x' }, { authorId: 'v' }, { authorId: null }, { requestDigest: 'd' }]) {
      port.findByClientId.mockResolvedValueOnce({ ...keyed, ...other });
      expect(await codesOf(mark.execute(marking()))).toEqual({ kind: 'conflict', errors: [{ field: 'clientId', code: PROGRESS_ERRORS.clientIdTaken }] });
    }
  });

  it('reads the key again when another request wrote under it meanwhile', async () => {
    port.markDone.mockRejectedValueOnce(new CompletionClientIdClash());
    port.findByClientId.mockResolvedValueOnce(null).mockResolvedValueOnce({ event: EVENT, taskId: 't', authorId: 'u', requestDigest: digestOf({ taskId: 't', basedOn: null }) });
    expect(await mark.execute(marking())).toEqual({ event: EVENT, replayed: true });
    port.markDone.mockRejectedValueOnce(new CompletionClientIdClash());
    port.findByClientId.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    expect(await codesOf(mark.execute(marking()))).toEqual({ kind: 'conflict', errors: [{ field: 'clientId', code: PROGRESS_ERRORS.clientIdTaken }] });
    const down = new Error('down');
    port.markDone.mockRejectedValueOnce(down);
    await expect(mark.execute(marking())).rejects.toBe(down);
  });

  it('says another event since basedOn by who and what, on a mark as on a reopening', async () => {
    const changed = { kind: 'changed', latest: { ...EVENT, kind: 'reopened', byLabel: null } };
    port.markDone.mockResolvedValue(changed);
    port.reopen.mockResolvedValue(changed);
    const expected = { kind: 'conflict', errors: [{ field: 'basedOn', code: PROGRESS_ERRORS.doneChanged, params: { byLabel: null, kind: 'reopened' } }] };
    expect(await codesOf(mark.execute(marking()))).toEqual(expected);
    expect(await codesOf(reopen.execute(new ReopenTaskCommand('o', 't', 'u', 'Oubli', 'e1')))).toEqual(expected);
  });

  it('refuses what the task is: unknown as not found, the rest by its own code', async () => {
    port.markDone.mockResolvedValueOnce('unknown');
    await expect(mark.execute(marking())).rejects.toBeInstanceOf(ResourceNotFoundException);
    const refusals = [
      ['completed', 'conflict', PLAN_EDIT_ERRORS.worksiteCompleted],
      ['children', 'invalid-input', PLAN_EDIT_ERRORS.taskHasChildren],
      ['control', 'invalid-input', PROGRESS_ERRORS.controlByCheck],
      ['measured', 'invalid-input', PROGRESS_ERRORS.measured],
    ] as const;
    for (const [refusal, kind, code] of refusals) {
      port.reopen.mockResolvedValueOnce(refusal);
      const error = await reopen.execute(new ReopenTaskCommand('o', 't', 'u', 'Oubli', null)).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(BoxRefusedException);
      expect(await codesOf(Promise.reject(error))).toEqual({ kind, errors: [{ field: 'id', code }] });
    }
  });

  it('reopens with the reason trimmed; refuses one blank or too long before anything, and a task not done', async () => {
    port.reopen.mockResolvedValueOnce({ kind: 'written', event: { ...EVENT, kind: 'reopened', reason: 'Oubli' } });
    expect(await reopen.execute(new ReopenTaskCommand('o', 't', 'u', '  Oubli \n', 'e1'))).toMatchObject({ kind: 'reopened' });
    expect(port.reopen).toHaveBeenCalledWith({ id: 't', organizationId: 'o' }, { id: 'u', label: 'Ali B.' }, 'e1', 'Oubli');

    expect(await codesOf(reopen.execute(new ReopenTaskCommand('o', 't', 'u', ' \t ', 'e1')))).toEqual({
      kind: 'invalid-input',
      errors: [{ field: 'reason', code: PROGRESS_ERRORS.reasonRequired }],
    });
    expect(await codesOf(reopen.execute(new ReopenTaskCommand('o', 't', 'u', 'x'.repeat(501), 'e1')))).toEqual({
      kind: 'invalid-input',
      errors: [{ field: 'reason', code: PROGRESS_ERRORS.reasonTooLong, params: { max: 500 } }],
    });
    expect(port.reopen).toHaveBeenCalledTimes(1);

    port.reopen.mockResolvedValueOnce({ kind: 'notDone' });
    expect(await codesOf(reopen.execute(new ReopenTaskCommand('o', 't', 'u', 'Oubli', null)))).toEqual({ kind: 'conflict', errors: [{ field: 'id', code: PROGRESS_ERRORS.notDone }] });
  });

  it('enters a percentage under the caller’s name, and says what the port found', async () => {
    port.enterPercentage.mockResolvedValueOnce('manualRemoved');
    const enter = new EnterTaskPercentageHandler(port as unknown as CompletionPort, accounts as unknown as AccountDirectory);
    expect(await enter.execute(new EnterTaskPercentageCommand('t', 'u', 60, 100))).toBe('manualRemoved');
    expect(port.enterPercentage).toHaveBeenCalledWith('t', { id: 'u', label: 'Ali B.' }, 60, 100);
  });

  it('lists the history as the port reads it', async () => {
    port.list.mockResolvedValue([EVENT]);
    expect(await new ListCompletionsHandler(port as unknown as CompletionPort).execute(new ListCompletionsQuery('t', false))).toEqual([EVENT]);
    expect(port.list).toHaveBeenCalledWith('t');
  });
});
