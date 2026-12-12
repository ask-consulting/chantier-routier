import { BadRequestException, HttpStatus } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { IMaterialConsumption } from '@chantia/shared';
import { ListConsumptionsQuery, RecordConsumptionCommand, ReplaceConsumptionCommand } from '../application/consumption.handlers';
import { ConsumptionController } from './consumption.controller';

/** The answers of the controller: 201 or 200, and the bounds passed on as they came. */
describe('the consumptions, the controller', () => {
  const LINE = { id: 'l1' } as IMaterialConsumption;
  const reply = () => ({ status: vi.fn() });
  const buses = (replayed: boolean) => {
    const queryBus = { execute: vi.fn(async () => []) };
    const commandBus = { execute: vi.fn(async (_command: object) => ({ line: LINE, replayed })) };
    return { queryBus, commandBus, controller: new ConsumptionController(queryBus as never, commandBus as never) };
  };
  const BODY = { clientId: 'k', taskId: 't', materialId: 'm', quantity: 1, usedOn: '2026-12-07' };

  it('answers 201 the first time, and 200 for a replay — record and replace alike', async () => {
    for (const replayed of [false, true]) {
      const { controller, commandBus } = buses(replayed);
      const answers = [reply(), reply()];
      expect(await controller.record('w', BODY, 'o', 'u', answers[0] as never)).toBe(LINE);
      expect(await controller.replace('l0', BODY, 'o', 'u', answers[1] as never)).toBe(LINE);
      expect(commandBus.execute.mock.calls.map(([command]) => command.constructor)).toEqual([RecordConsumptionCommand, ReplaceConsumptionCommand]);
      for (const answer of answers) {
        expect(answer.status).toHaveBeenCalledTimes(replayed ? 1 : 0);
        if (replayed) {
          expect(answer.status).toHaveBeenCalledWith(HttpStatus.OK);
        }
      }
    }
  });

  it('passes the bounds as they came — the handler judges them — and a taskId only if it is a uuid', async () => {
    const { controller, queryBus } = buses(false);
    await controller.list(false, 'w', '2026-12-01', ['2026-12-07'], undefined);
    expect(queryBus.execute).toHaveBeenLastCalledWith(new ListConsumptionsQuery('w', '2026-12-01', '', undefined));
    const task = '6f0c1a8e-3b7d-4c2a-9e1f-0a1b2c3d4e5f';
    await controller.list(false, 'w', '2026-12-01', '2026-12-07', task);
    expect(queryBus.execute).toHaveBeenLastCalledWith(new ListConsumptionsQuery('w', '2026-12-01', '2026-12-07', task));
    expect(() => controller.list(false, 'w', '2026-12-01', '2026-12-07', 'x')).toThrow(BadRequestException);
    expect(() => controller.list(false, 'w', '2026-12-01', '2026-12-07', [task])).toThrow(BadRequestException);
  });
});
