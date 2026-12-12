import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SEND_ERRORS } from '@chantia/shared';
import type { ReactNode } from 'react';
import { ApiError } from './http-client';
import { agrees, leftUnknown, readsAs, useCreation, type FoundAgainError } from './create-again';

interface Sent {
  name: string;
}
interface Row extends Sent {
  id: string;
}

const refusal = (status: number, code?: string) => new ApiError(status, 'x', code ? [{ field: 'request', code, message: 'x' }] : undefined);
const create = vi.fn<(data: Sent, sendId: string) => Promise<Row | null>>();
const find = vi.fn<(sent: Sent) => Promise<Row | undefined>>();
const readAgain = vi.fn();
const onSuccess = vi.fn();
const ids = () => create.mock.calls.map(([, id]) => id);

const form = () => {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useCreation<Sent, Row>({ create, find, onSuccess, readAgain }), { wrapper });
  return {
    press: (name: string) => act(() => result.current.mutateAsync({ name }).catch((error: unknown) => error)),
    another: () => act(() => result.current.another()),
    forget: () => act(() => result.current.forget()),
  };
};

beforeEach(() => {
  vi.resetAllMocks();
  find.mockResolvedValue(undefined);
  create.mockResolvedValue({ id: 'r-1', name: 'Ali' });
});
afterEach(cleanup);

describe('a creation pressed again while its form stays open', () => {
  it('the first send goes without reading anything', async () => {
    await form().press('Ali');
    expect(find).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('no answer, then the same content: the list is read first, and it goes under the same id', async () => {
    create.mockRejectedValueOnce(new Error('Network Error'));
    const { press } = form();
    await press('Ali');
    expect(readAgain).toHaveBeenCalledTimes(1);
    await press('Ali');
    expect(find).toHaveBeenCalledWith({ name: 'Ali' });
    expect(find.mock.invocationCallOrder[0]!).toBeLessThan(create.mock.invocationCallOrder[1]!);
    expect(ids()[1]).toBe(ids()[0]);
  });

  it('another content never goes under that id — and what is looked for is what was sent', async () => {
    create.mockRejectedValueOnce(new Error('Network Error'));
    const { press } = form();
    await press('Ali');
    await press('Sami');
    expect(find.mock.calls).toEqual([[{ name: 'Ali' }]]);
    expect(ids()[1]).not.toBe(ids()[0]);
  });

  it('back to the first content: its id again', async () => {
    create.mockRejectedValueOnce(new Error('lost')).mockRejectedValueOnce(new Error('lost'));
    const { press } = form();
    await press('Ali');
    await press('Sami');
    await press('Ali');
    expect(ids()[2]).toBe(ids()[0]);
    expect(find.mock.calls.slice(1)).toEqual([[{ name: 'Ali' }], [{ name: 'Sami' }]]);
  });

  it('one like it in the list: nothing goes, until it is said to be another — then under a new id', async () => {
    create.mockRejectedValueOnce(new Error('Network Error'));
    find.mockResolvedValue({ id: 'r-9', name: 'Ali' });
    const { press, another } = form();
    await press('Ali');
    const said = (await press('Ali')) as FoundAgainError<Row>;
    expect([leftUnknown(said), said.row.id]).toEqual(['foundAgain', 'r-9']);
    await press('Ali');
    expect(create).toHaveBeenCalledTimes(1);
    await another();
    await press('Ali');
    expect(ids()[1]).not.toBe(ids()[0]);
  });

  it('the list not read: nothing goes', async () => {
    create.mockRejectedValueOnce(new Error('Network Error'));
    find.mockRejectedValueOnce(new Error('Network Error'));
    const { press } = form();
    await press('Ali');
    expect(leftUnknown(await press('Ali'))).toBe('listUnread');
    expect(create).toHaveBeenCalledTimes(1);
    expect(readAgain).toHaveBeenCalledTimes(1);
  });

  it('a plain refusal leaves nothing to look for', async () => {
    create.mockRejectedValueOnce(refusal(400));
    const { press } = form();
    expect(leftUnknown(await press('Ali'))).toBeNull();
    await press('Ali');
    expect(find).not.toHaveBeenCalled();
    expect(readAgain).not.toHaveBeenCalled();
  });

  it('a refusal after a lost answer says nothing of the first send: still looked for', async () => {
    create.mockRejectedValueOnce(new Error('lost')).mockRejectedValueOnce(refusal(400));
    const { press } = form();
    await press('Ali');
    await press('Sami');
    await press('Sami');
    expect(find.mock.calls).toEqual([[{ name: 'Ali' }], [{ name: 'Ali' }]]);
  });

  it('« perhaps recorded » keeps the id; the API’s own 500 has ended and frees it', async () => {
    create.mockRejectedValueOnce(refusal(409, SEND_ERRORS.maybeRecorded)).mockRejectedValueOnce(refusal(503)).mockRejectedValueOnce(refusal(500));
    const { press } = form();
    await press('Ali');
    await press('Ali');
    await press('Ali');
    await press('Ali');
    expect(new Set(ids().slice(0, 3)).size).toBe(1);
    expect(ids()[3]).not.toBe(ids()[0]);
    expect(find).toHaveBeenCalledTimes(3);
  });

  it.each(['recorded', 'closed'])('once %s, the next one starts anew', async (how) => {
    create.mockRejectedValueOnce(new Error('lost'));
    const { press, forget } = form();
    await press('Ali');
    if (how === 'closed') {
      await forget();
    } else {
      await press('Ali');
    }
    find.mockClear();
    await press('Ali');
    expect(find).not.toHaveBeenCalled();
    expect(ids().at(-1)).not.toBe(ids()[0]);
  });
});

it('reads two texts as the same, and lets a box left empty say nothing', () => {
  expect([readsAs(' Ali  BEN ', 'ali ben'), readsAs(null, ''), readsAs('Ali', 'Sami')]).toEqual([true, true, false]);
  expect([agrees('', 'maçon'), agrees('Maçon', 'maçon'), agrees('maçon', null)]).toEqual([true, true, false]);
});
