import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ContractImportGate, IMPORT_RATE } from './contract-import.gate';

const codeOf = (attempt: () => unknown): string | null => {
  try {
    attempt();
    return null;
  } catch (error) {
    const body = (error as HttpException).getResponse() as { errors: { code: string }[] };
    expect((error as HttpException).getStatus()).toBe(429);
    return body.errors[0]!.code;
  }
};

describe('ContractImportGate', () => {
  it('reads one file at a time: a second read meanwhile answers 429 at once, the next one passes', async () => {
    const gate = new ContractImportGate();
    let finish!: () => void;
    const first = gate.alone(() => new Promise<string>((resolve) => (finish = () => resolve('first'))));

    await expect(gate.alone(async () => 'second')).rejects.toMatchObject({
      response: { errors: [expect.objectContaining({ code: 'contractImport.errors.busy' })] },
    });
    finish();
    await expect(first).resolves.toBe('first');
    await expect(gate.alone(async () => 'third')).resolves.toBe('third');
  });

  it('frees the reading on a refused file too', async () => {
    const gate = new ContractImportGate();
    await expect(gate.alone(async () => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
    await expect(gate.alone(async () => 'next')).resolves.toBe('next');
  });

  it('lets an account start ten reads a minute, each account its own', () => {
    let now = 1_000_000;
    const gate = new ContractImportGate(() => now);
    for (let i = 0; i < IMPORT_RATE.limit; i += 1) {
      expect(codeOf(() => gate.admit('u-1'))).toBeNull();
    }
    expect(codeOf(() => gate.admit('u-1'))).toBe('contractImport.errors.tooMany');
    expect(codeOf(() => gate.admit('u-2'))).toBeNull();

    now += IMPORT_RATE.windowMs + 1;
    expect(codeOf(() => gate.admit('u-1'))).toBeNull();
  });
});
