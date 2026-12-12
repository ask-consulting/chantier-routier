import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MockAdapter from 'axios-mock-adapter';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SEND_ERRORS, SEND_ID_HEADER } from '@chantia/shared';
import type { ReactNode } from 'react';
import { apiClient, createOnce, setAccessToken, setSessionRefresher } from './http-client';

let api: MockAdapter;
beforeEach(() => {
  api = new MockAdapter(apiClient);
});
afterEach(() => {
  cleanup();
  api.restore();
  setAccessToken(null);
  setSessionRefresher(null);
});
const conflict = (code: string) => [409, { message: 'x', errors: [{ field: 'request', code, message: 'x' }] }] as const;
const ids = () => (api.history.post ?? []).map((call) => call.headers?.[SEND_ID_HEADER] as string);

describe('createOnce', () => {
  it('draws one id per call, the same when the call goes again after a 401', async () => {
    api.onPost('/workers').replyOnce(401).onPost('/workers').reply(201, { id: 'w' });
    setAccessToken('old');
    setSessionRefresher(async () => {
      setAccessToken('new');
      return 'new';
    });
    expect(await createOnce('/workers', { name: 'x' })).toEqual({ id: 'w' });
    await createOnce('/workers', { name: 'x' });
    const [first, again, next] = ids();
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(again).toBe(first);
    expect(next).not.toBe(first);
  });

  it('recorded already: a success, with nothing to show', async () => {
    api.onPost('/workers').reply(...conflict(SEND_ERRORS.alreadyRecorded));
    expect(await createOnce('/workers', {})).toBeNull();
  });

  it.each([SEND_ERRORS.maybeRecorded, SEND_ERRORS.keyReused, 'form.errors.supplierTaxIdTaken'])('%s stays a failure', async (code) => {
    api.onPost('/workers').reply(...conflict(code));
    await expect(createOnce('/workers', {})).rejects.toMatchObject({ status: 409 });
  });
});

/** The web's creations among the API's `@RunOnce()` routes; the company's own plan is not created from here. */
const CREATES: [file: string, hook: string, args: unknown[], variables: unknown][] = [
  ['workers/api/worker', 'useCreateWorker', [], {}],
  ['clients/api/client', 'useCreateClient', [], {}],
  ['suppliers/api/supplier', 'useSaveSupplier', [], { data: {} }],
  ['equipment/api/equipment', 'useCreateEquipment', [], {}],
  ['planning/api/planning', 'useAddWorksiteTask', ['w'], {}],
];

describe.each(CREATES)('%s %s', (file, hook, args, variables) => {
  // @ts-expect-error -- Vite's own, for the tests only: the app is not built with it.
  const files = import.meta.glob('../../features/*/api/*.queries.ts') as Record<string, () => Promise<unknown>>;
  const send = async () => {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const read = vi.spyOn(client, 'invalidateQueries');
    const queries = (await files[`../../features/${file}.queries.ts`]!()) as Record<string, (...given: unknown[]) => unknown>;
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => queries[hook]!(...args), { wrapper });
    const settled = vi.fn();
    act(() =>
      (result.current as { mutate: (given: unknown, callbacks: object) => void }).mutate(variables, {
        onSuccess: () => settled('done'),
        onError: () => settled('failed'),
      }),
    );
    await waitFor(() => expect(settled).toHaveBeenCalled());
    return [settled.mock.calls[0]![0], read.mock.calls.length > 0];
  };

  it('goes under an id; recorded already, it is done and the list is read again', async () => {
    api.onPost().reply(...conflict(SEND_ERRORS.alreadyRecorded));
    expect(await send()).toEqual(['done', true]);
    expect(ids()[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('with no answer, or perhaps recorded, it failed and the list is read again', async () => {
    api.onPost().replyOnce(...conflict(SEND_ERRORS.maybeRecorded)).onPost().networkErrorOnce().onPost().replyOnce(503);
    expect([await send(), await send(), await send()]).toEqual([['failed', true], ['failed', true], ['failed', true]]);
  });

  it('refused, nothing is there to read', async () => {
    api.onPost().reply(400, { message: 'x' });
    expect(await send()).toEqual(['failed', false]);
  });
});
