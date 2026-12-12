import { HttpStatus } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ICompletionEvent } from '@chantia/shared';
import { ListCompletionsQuery, MarkTaskDoneCommand, ReopenTaskCommand } from '../application/completion.handlers';
import { CompletionController } from './completion.controller';

const EVENT: ICompletionEvent = { id: 'e1', kind: 'done', at: '2026-12-07T09:00:00.000Z', byLabel: 'Ali B.', reason: null };

describe('the box « done », its controller', () => {
  it('answers 201 for a new mark and 200 for one already there; passes the caller’s company and id', async () => {
    for (const replayed of [false, true]) {
      const commandBus = { execute: vi.fn(async (_command: object) => ({ event: EVENT, replayed })) };
      const controller = new CompletionController(commandBus as never, { execute: vi.fn() } as never);
      const reply = { status: vi.fn() };
      expect(await controller.markDone('t', { clientId: 'k', basedOn: null }, { id: 'u', organizationId: 'o' } as never, reply as never)).toBe(EVENT);
      expect(commandBus.execute.mock.calls[0]![0]).toEqual(new MarkTaskDoneCommand('o', 't', 'u', 'k', null));
      expect(reply.status.mock.calls).toEqual(replayed ? [[HttpStatus.OK]] : []);
    }
  });

  it('reopens and lists through the buses', async () => {
    const commandBus = { execute: vi.fn(async () => EVENT) };
    const queryBus = { execute: vi.fn(async () => [EVENT]) };
    const controller = new CompletionController(commandBus as never, queryBus as never);
    expect(await controller.reopen('t', { reason: 'Oubli', basedOn: 'e1' }, { id: 'u', organizationId: 'o' } as never)).toBe(EVENT);
    expect(commandBus.execute).toHaveBeenCalledWith(new ReopenTaskCommand('o', 't', 'u', 'Oubli', 'e1'));
    expect(await controller.list(true, 't')).toEqual([EVENT]);
    expect(queryBus.execute).toHaveBeenCalledWith(new ListCompletionsQuery('t', true));
  });
});
