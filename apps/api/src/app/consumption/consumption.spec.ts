import { describe, expect, it, vi } from 'vitest';
import { CONSUMPTION_ERRORS, IMaterialConsumption, IRecordConsumption, MaterialUnit, siteToday } from '@chantia/shared';
import { DomainException } from '@shared/domain/domain.exception';
import { addDays } from '../journal/domain/journal-rules';
import {
  CancelConsumptionCommand,
  CancelConsumptionHandler,
  ListConsumptionsHandler,
  ListConsumptionsQuery,
  RecordConsumptionCommand,
  RecordConsumptionHandler,
  ReplaceConsumptionCommand,
  ReplaceConsumptionHandler,
} from './application/consumption.handlers';
import { consumptionDigest, KeyedConsumption, usedOnInRange } from './domain/consumption';
import { ConsumptionClientIdClash, ConsumptionPort } from './domain/consumption.port';

const today = () => siteToday(new Date());
const LINE = { id: 'l1', clientId: 'k1' } as IMaterialConsumption;
const ASKED: IRecordConsumption = { clientId: 'k1', taskId: 't', materialId: 'm', quantity: 2, usedOn: '' };

/** A port whose every answer is given by the test: the handlers' choices alone are tried here. */
function aPort(over: Partial<ConsumptionPort> = {}): ConsumptionPort {
  return {
    usableMaterial: vi.fn(async () => ({ kind: 'catalog' as const, id: 'm', unit: MaterialUnit.TONNE })),
    findByClientId: vi.fn(async () => null),
    findLine: vi.fn(async () => ({ worksiteId: 'w', usedOn: today(), cancelled: false })),
    record: vi.fn(async () => LINE),
    cancel: vi.fn(async () => LINE),
    replace: vi.fn(async () => LINE),
    list: vi.fn(async () => []),
    ...over,
  };
}
const accounts = { activeNames: vi.fn(async () => [{ id: 'u', firstName: 'Ali', lastName: 'B.' }]) } as never;
const asked = (over: Partial<IRecordConsumption> = {}) => ({ ...ASKED, usedOn: today(), ...over });
const keyed = (over: Partial<KeyedConsumption> = {}): KeyedConsumption => ({
  line: LINE,
  worksiteId: 'w',
  authorId: 'u',
  requestDigest: consumptionDigest({ worksiteId: 'w', taskId: 't', materialId: 'm', quantity: 2, usedOn: today() }),
  replacesId: null,
  ...over,
});
const code = async (work: Promise<unknown>) => {
  const error = await work.then(
    () => null,
    (caught: unknown) => caught,
  );
  return error instanceof DomainException ? (error.fieldErrors ?? []).map((one) => `${one.field}:${one.code}`).join() : String(error);
};

describe('a day of consumption', () => {
  it('is today or one of the seven days before, never to come', () => {
    expect(usedOnInRange('2026-12-07', '2026-12-07')).toBe(true);
    expect(usedOnInRange('2026-11-30', '2026-12-07')).toBe(true);
    expect(usedOnInRange('2026-11-29', '2026-12-07')).toBe(false);
    expect(usedOnInRange('2026-12-08', '2026-12-07')).toBe(false);
    expect(usedOnInRange('2026-02-30', '2026-03-01')).toBe(false);
  });
});

describe('recording a line', () => {
  const record = (port: ConsumptionPort, data = asked()) => new RecordConsumptionHandler(port, accounts).execute(new RecordConsumptionCommand('o', 'w', 'u', data));

  it('writes it, named after its author, the first time', async () => {
    const port = aPort();
    expect(await record(port)).toEqual({ line: LINE, replayed: false });
    expect(port.record).toHaveBeenCalledWith(expect.objectContaining({ worksiteId: 'w', author: expect.objectContaining({ id: 'u' }), requestDigest: keyed().requestDigest }));
  });

  it('answers the line again for the same request under its key, before any other check', async () => {
    const port = aPort({ findByClientId: vi.fn(async () => keyed()), usableMaterial: vi.fn(async () => null) });
    expect(await record(port)).toEqual({ line: LINE, replayed: true });
    expect(port.record).not.toHaveBeenCalled();
  });

  it('refuses the key under another author, another body or a replace', async () => {
    const taken = `clientId:${CONSUMPTION_ERRORS.clientIdTaken}`;
    expect(await code(record(aPort({ findByClientId: vi.fn(async () => keyed({ authorId: 'v' })) })))).toBe(taken);
    expect(await code(record(aPort({ findByClientId: vi.fn(async () => keyed({ requestDigest: 'x' })) })))).toBe(taken);
    expect(await code(record(aPort({ findByClientId: vi.fn(async () => keyed({ replacesId: 'l0' })) })))).toBe(taken);
  });

  it('looks again at a key taken between the look and the write: the same request, or a clash', async () => {
    const lookups = [null, keyed()];
    const port = aPort({ findByClientId: vi.fn(async () => lookups.shift() ?? null), record: vi.fn(async () => Promise.reject(new ConsumptionClientIdClash())) });
    expect(await record(port)).toEqual({ line: LINE, replayed: true });
    const gone = aPort({ record: vi.fn(async () => Promise.reject(new ConsumptionClientIdClash())) });
    await expect(record(gone)).rejects.toBeInstanceOf(ConsumptionClientIdClash);
    const down = new Error('down');
    await expect(record(aPort({ record: vi.fn(async () => Promise.reject(down)) }))).rejects.toBe(down);
  });

  it('refuses a day out of range, a material unknown, and says each refusal of the task', async () => {
    expect(await code(record(aPort(), asked({ usedOn: addDays(today(), 1) })))).toBe(`usedOn:${CONSUMPTION_ERRORS.usedOnOutOfRange}`);
    expect(await code(record(aPort({ usableMaterial: vi.fn(async () => null) })))).toBe(`materialId:${CONSUMPTION_ERRORS.materialUnknown}`);
    expect(await code(record(aPort({ record: vi.fn(async () => 'unknown' as const) })))).toBe(`taskId:${CONSUMPTION_ERRORS.notYours}`);
    expect(await code(record(aPort({ record: vi.fn(async () => 'hasChildren' as const) })))).toBe(`taskId:${CONSUMPTION_ERRORS.taskHasChildren}`);
    expect(await code(record(aPort({ record: vi.fn(async () => 'completed' as const) })))).toBe(`taskId:${CONSUMPTION_ERRORS.worksiteCompleted}`);
  });
});

describe('cancelling a line', () => {
  const cancel = (port: ConsumptionPort) => new CancelConsumptionHandler(port, accounts).execute(new CancelConsumptionCommand('o', 'l1', 'u'));

  it('cancels it, in the caller’s company, named', async () => {
    const port = aPort();
    expect(await cancel(port)).toBe(LINE);
    expect(port.cancel).toHaveBeenCalledWith('l1', 'o', expect.objectContaining({ id: 'u' }));
  });

  it('says none, cancelled already — whatever the day — a day too old, and what the lock found', async () => {
    expect(await code(cancel(aPort({ findLine: vi.fn(async () => null) })))).toBe(`id:${CONSUMPTION_ERRORS.notYours}`);
    expect(await code(cancel(aPort({ findLine: vi.fn(async () => ({ worksiteId: 'w', usedOn: '2020-01-01', cancelled: true })) })))).toBe(`id:${CONSUMPTION_ERRORS.alreadyCancelled}`);
    expect(await code(cancel(aPort({ findLine: vi.fn(async () => ({ worksiteId: 'w', usedOn: '2020-01-01', cancelled: false })) })))).toBe(`usedOn:${CONSUMPTION_ERRORS.usedOnOutOfRange}`);
    expect(await code(cancel(aPort({ cancel: vi.fn(async () => 'unknown' as const) })))).toBe(`id:${CONSUMPTION_ERRORS.notYours}`);
    expect(await code(cancel(aPort({ cancel: vi.fn(async () => 'cancelled' as const) })))).toBe(`id:${CONSUMPTION_ERRORS.alreadyCancelled}`);
    expect(await code(cancel(aPort({ cancel: vi.fn(async () => 'completed' as const) })))).toBe(`taskId:${CONSUMPTION_ERRORS.worksiteCompleted}`);
  });
});

describe('replacing a line', () => {
  const replace = (port: ConsumptionPort, data = asked({ clientId: 'k2' })) => new ReplaceConsumptionHandler(port, accounts).execute(new ReplaceConsumptionCommand('o', 'l0', 'u', data));

  it('writes the new line on the old one’s worksite, in one write', async () => {
    const port = aPort();
    expect(await replace(port)).toEqual({ line: LINE, replayed: false });
    expect(port.replace).toHaveBeenCalledWith('l0', expect.objectContaining({ worksiteId: 'w', clientId: 'k2' }));
  });

  it('answers this very replace again even though the old line is cancelled by now', async () => {
    const port = aPort({ findByClientId: vi.fn(async () => keyed({ replacesId: 'l0' })), findLine: vi.fn(async () => ({ worksiteId: 'w', usedOn: today(), cancelled: true })) });
    expect(await replace(port, asked())).toEqual({ line: LINE, replayed: true });
  });

  it('says none, replaced already, a day too old for the old line or the new, and what the locks found', async () => {
    expect(await code(replace(aPort({ findLine: vi.fn(async () => null) })))).toBe(`id:${CONSUMPTION_ERRORS.notYours}`);
    expect(await code(replace(aPort({ findLine: vi.fn(async () => ({ worksiteId: 'w', usedOn: today(), cancelled: true })) })))).toBe(`id:${CONSUMPTION_ERRORS.alreadyCancelled}`);
    expect(await code(replace(aPort({ findLine: vi.fn(async () => ({ worksiteId: 'w', usedOn: '2020-01-01', cancelled: false })) })))).toBe(`usedOn:${CONSUMPTION_ERRORS.usedOnOutOfRange}`);
    expect(await code(replace(aPort(), asked({ clientId: 'k2', usedOn: addDays(today(), -8) })))).toBe(`usedOn:${CONSUMPTION_ERRORS.usedOnOutOfRange}`);
    expect(await code(replace(aPort({ replace: vi.fn(async () => 'cancelled' as const) })))).toBe(`id:${CONSUMPTION_ERRORS.alreadyCancelled}`);
    expect(await code(replace(aPort({ replace: vi.fn(async () => 'unknown' as const) })))).toBe(`taskId:${CONSUMPTION_ERRORS.notYours}`);
  });
});

describe('listing the lines', () => {
  const list = (from: string, to: string, taskId?: string) => {
    const port = aPort();
    return { port, done: new ListConsumptionsHandler(port).execute(new ListConsumptionsQuery('w', from, to, taskId)) };
  };

  it('reads a period of 31 days at most, one task’s if named', async () => {
    const { port, done } = list('2026-11-07', '2026-12-07', 't');
    await done;
    expect(port.list).toHaveBeenCalledWith('w', '2026-11-07', '2026-12-07', 't');
  });

  it('refuses bounds that are not days, the wrong way round, or more than 31 days apart', async () => {
    for (const [from, to] of [
      ['x', '2026-12-07'],
      ['2026-12-07', ''],
      ['2026-12-07', '2026-12-06'],
      ['2026-11-06', '2026-12-07'],
    ]) {
      expect(await code(list(from!, to!).done)).toBe('from:form.errors.invalid');
    }
  });
});
