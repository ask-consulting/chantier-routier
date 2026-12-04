import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateWorkerDto } from './create-worker.dto';
import { GetWorkersDto } from './get-workers.dto';

async function invalid(cls: new () => object, body: object): Promise<string[]> {
  return (await validate(plainToInstance(cls, body))).map((error) => error.property);
}

describe('GetWorkersDto', () => {
  it('sorts by name, never by the rate — a sort would rank the pay', async () => {
    expect(await invalid(GetWorkersDto, { sortField: 'name' })).toEqual([]);
    expect(await invalid(GetWorkersDto, { sortField: 'hourlyRate' })).toEqual(['sortField']);
  });
});

describe('CreateWorkerDto', () => {
  it('takes a worker whose rate is still to be set', async () => {
    expect(await invalid(CreateWorkerDto, { name: 'Amina Cherif' })).toEqual([]);
    expect(await invalid(CreateWorkerDto, { name: 'Amina Cherif', hourlyRate: 0 })).toEqual(['hourlyRate']);
  });
});
