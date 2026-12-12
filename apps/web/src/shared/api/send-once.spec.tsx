import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { apiClient } from './http-client';
import { useSendOnce } from './send-once';

interface Sends {
  mutate: (variables: unknown, callbacks?: { onSuccess?: () => void; onError?: () => void }) => void;
  mutateAsync: (variables: unknown) => Promise<unknown>;
  isError: boolean;
  isPending: boolean;
}
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>{children}</QueryClientProvider>
);
afterEach(cleanup);

describe('useSendOnce', () => {
  const begin = () => {
    const answers: { resolve: (value: string) => void; reject: (error: Error) => void }[] = [];
    const send = vi.fn((_: string) => new Promise<string>((resolve, reject) => answers.push({ resolve, reject })));
    const { result } = renderHook(() => useSendOnce({ mutationFn: send }), { wrapper });
    return { answers, send, result };
  };

  it('pressed twice in one frame, sends once — the second press says nothing', async () => {
    const { answers, send, result } = begin();
    const [first, second] = [vi.fn(), vi.fn()];
    act(() => {
      result.current.mutate('a', { onSuccess: first });
      result.current.mutate('a', { onSuccess: second });
    });
    await waitFor(() => expect(result.current.isPending).toBe(true));
    await act(async () => answers[0]!.resolve('done'));
    expect(send).toHaveBeenCalledTimes(1);
    expect([first, second].map((call) => call.mock.calls.length)).toEqual([1, 0]);
  });

  it.each(['answered', 'refused'] as const)('once %s, sends again', async (end) => {
    const { answers, send, result } = begin();
    act(() => result.current.mutate('a'));
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => (end === 'answered' ? answers[0]!.resolve('done') : answers[0]!.reject(new Error('no'))));
    await waitFor(() => expect([result.current.isPending, result.current.isError]).toEqual([false, end === 'refused']));
    act(() => result.current.mutate('b'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });

  it('taken back while it waits for the network: never sent — and the next one goes', async () => {
    const { answers, send, result } = begin();
    onlineManager.setOnline(false);
    act(() => result.current.mutate('a'));
    await waitFor(() => expect(result.current.isPaused).toBe(true));
    act(() => expect(result.current.takeBack()).toBe(true));
    await waitFor(() => expect(result.current.isPending).toBe(false));
    await act(async () => onlineManager.setOnline(true));
    expect(send).not.toHaveBeenCalled();

    act(() => result.current.mutate('b'));
    await waitFor(() => expect(answers).toHaveLength(1));
    // Gone: it can no longer be taken back, and its answer is waited for.
    act(() => expect(result.current.takeBack()).toBe(false));
    expect(result.current.isPending).toBe(true);
    await act(async () => answers[0]!.resolve('done'));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('waited for, both presses get the same answer', async () => {
    const { answers, send, result } = begin();
    let both!: Promise<string[]>;
    act(() => {
      both = Promise.all([result.current.mutateAsync('a'), result.current.mutateAsync('a')]);
    });
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => answers[0]!.resolve('done'));
    expect(await both).toEqual(['done', 'done']);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

/** Every hook that creates something without a lock of its own. `pick`: one of several it gives back. */
const CREATES: [file: string, hook: string, pick: string | null, args: unknown[], variables: unknown][] = [
  ['access/api/access', 'useSaveProfile', null, [null], { name: 'x' }],
  ['access/api/access', 'useInviteExternal', null, [], {}],
  ['clients/api/client', 'useCreateClient', null, [], {}],
  ['contract/api/contract', 'useRecordQuantity', null, ['w'], { shareId: 's', data: {} }],
  ['contract/api/contract', 'useSaveContractItem', null, ['w'], { id: null, data: {} }],
  ['contract/api/contract', 'useImportContractItems', null, ['w'], { file: new File(['x'], 'x.csv') }],
  ['dao-imports/api/dao-imports', 'useUploadDaoImport', null, [], [new File(['x'], 'x.pdf')]],
  ['equipment/api/equipment', 'useCreateEquipment', null, [], {}],
  ['equipment/api/equipment', 'useCreateAssignment', null, [], {}],
  ['invitations/api/invitation', 'useCreateInvitation', null, [], {}],
  ['materials/api/materials', 'useOwnMaterialChanges', 'create', [], {}],
  ['materials/api/materials', 'useTaskMaterialChanges', 'plan', ['w'], { taskId: 't', data: {} }],
  ['my-worksites/api/my-worksites', 'useTaskTeamChanges', 'assignWorker', ['w'], { taskId: 't', data: {} }],
  ['my-worksites/api/my-worksites', 'useTaskTeamChanges', 'attachWorker', ['w'], {}],
  ['my-worksites/api/my-worksites', 'useTaskTeamChanges', 'linkEquipment', ['w'], { taskId: 't', bookingId: 'b' }],
  ['planning/api/planning', 'useAddWorksiteTask', null, ['w'], {}],
  ['planning/api/planning', 'useInitializeWorksitePlan', null, ['w'], {}],
  ['planning/api/planning', 'useCreatePlanFromProposal', null, ['w'], {}],
  ['planning/api/planning', 'useCreateTaskLink', null, ['w'], {}],
  ['purchases/api/purchase', 'useIssuePurchaseOrder', null, ['w'], {}],
  ['suppliers/api/supplier', 'useCreateSupplier', null, [], { data: {} }],
  ['workers/api/worker', 'useCreateWorker', null, [], {}],
  ['worksites/api/worksite', 'useCreateWorksite', null, [], {}],
];

describe('what creates, pressed twice at once', () => {
  // Read by path: the features' own files are not imported from here.
  // @ts-expect-error -- Vite's own, for the tests only: the app is not built with it.
  const files = import.meta.glob('../../features/*/api/*.queries.ts') as Record<string, () => Promise<unknown>>;
  let api: MockAdapter;
  beforeEach(() => {
    api = new MockAdapter(apiClient);
    api.onAny().reply(201, {});
  });
  afterEach(() => api.restore());

  it.each(CREATES)('%s %s %s: one', async (file, hook, pick, args, variables) => {
    const queries = (await files[`../../features/${file}.queries.ts`]!()) as Record<string, (...given: unknown[]) => unknown>;
    const { result } = renderHook(() => queries[hook]!(...args), { wrapper });
    const sends = () => (pick === null ? result.current : (result.current as Record<string, unknown>)[pick]) as Sends;
    const done = vi.fn();
    act(() => {
      sends().mutate(variables, { onSuccess: done });
      sends().mutate(variables, { onSuccess: done });
    });
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect([...(api.history.post ?? []), ...(api.history.put ?? [])]).toHaveLength(1);
  });
});
