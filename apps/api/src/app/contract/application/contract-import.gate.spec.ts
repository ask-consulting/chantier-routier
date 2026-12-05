import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ContractImportGate, IMPORT_RATE, IMPORT_TURN_MS, isImportBusy } from './contract-import.gate';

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

const busy = { response: { errors: [expect.objectContaining({ code: 'contractImport.errors.busy' })] } };

describe('ContractImportGate', () => {
  it('reads one file at a time: a second read meanwhile answers 429 at once, the next one passes', async () => {
    const gate = new ContractImportGate();
    let finish!: () => void;
    const first = gate.alone('org-1', () => new Promise<string>((resolve) => (finish = () => resolve('first'))));

    await expect(gate.alone('org-1', async () => 'second')).rejects.toMatchObject(busy);
    finish();
    await expect(first).resolves.toBe('first');
    await expect(gate.alone('org-1', async () => 'third')).resolves.toBe('third');
  });

  it('frees the reading on a refused file too', async () => {
    const gate = new ContractImportGate();
    await expect(gate.alone('org-1', async () => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
    await expect(gate.alone('org-1', async () => 'next')).resolves.toBe('next');
  });

  it('lets an account start ten reads a minute, each account its own', () => {
    let now = 1_000_000;
    const gate = new ContractImportGate(() => now);
    for (let i = 0; i < IMPORT_RATE.limit; i += 1) {
      expect(codeOf(() => gate.admit('u-1', 'org-1'))).toBeNull();
    }
    expect(codeOf(() => gate.admit('u-1', 'org-1'))).toBe('contractImport.errors.tooMany');
    expect(codeOf(() => gate.admit('u-2', 'org-1'))).toBeNull();

    now += IMPORT_RATE.windowMs + 1;
    expect(codeOf(() => gate.admit('u-1', 'org-1'))).toBeNull();
  });

  it('lets a company start twenty reads a minute, all its accounts together, each company its own', () => {
    let now = 1_000_000;
    const gate = new ContractImportGate(() => now);
    for (let i = 0; i < IMPORT_RATE.companyLimit; i += 1) {
      expect(codeOf(() => gate.admit(`u-${i}`, 'org-1'))).toBeNull();
    }
    expect(codeOf(() => gate.admit('u-new', 'org-1'))).toBe('contractImport.errors.tooMany');
    expect(codeOf(() => gate.admit('u-other', 'org-2'))).toBeNull();

    now += IMPORT_RATE.windowMs + 1;
    expect(codeOf(() => gate.admit('u-new', 'org-1'))).toBeNull();
  });

  it('counts nothing for a request it refuses', () => {
    const gate = new ContractImportGate(() => 1_000_000);
    for (let i = 0; i < IMPORT_RATE.limit; i += 1) {
      gate.admit('u-1', 'org-1');
    }
    for (let i = 0; i < 50; i += 1) {
      expect(codeOf(() => gate.admit('u-1', 'org-1'))).toBe('contractImport.errors.tooMany');
    }
    // The company counted ten, not sixty: its other accounts still have ten more.
    for (let i = 0; i < IMPORT_RATE.companyLimit - IMPORT_RATE.limit; i += 1) {
      expect(codeOf(() => gate.admit(`u-${i + 2}`, 'org-1'))).toBeNull();
    }
  });

  it('takes back the count of a request turned away as busy — once', () => {
    const gate = new ContractImportGate(() => 1_000_000);
    for (let i = 0; i < 100; i += 1) {
      const takeBack = gate.admit('u-1', 'org-1');
      takeBack();
      takeBack();
    }
    // A hundred turned away: still all ten of the account's, twenty of the company's.
    for (let i = 0; i < IMPORT_RATE.limit; i += 1) {
      expect(codeOf(() => gate.admit('u-1', 'org-1'))).toBeNull();
    }
    for (let i = 0; i < IMPORT_RATE.companyLimit - IMPORT_RATE.limit; i += 1) {
      expect(codeOf(() => gate.admit(`u-${i + 2}`, 'org-1'))).toBeNull();
    }
  });

  it('tells its busy refusal from any other error', async () => {
    const gate = new ContractImportGate();
    let finish!: () => void;
    const first = gate.alone('org-1', () => new Promise<void>((resolve) => (finish = resolve)));
    const refused = await gate.alone('org-2', async () => 'meanwhile').catch((error: unknown) => error);
    finish();
    await first;

    expect(isImportBusy(refused)).toBe(true);
    expect(isImportBusy(new Error('busy'))).toBe(false);
    expect(isImportBusy((() => {
      try {
        gate.admit('u', 'o');
        for (let i = 0; i < 20; i += 1) gate.admit('u', 'o');
      } catch (error) {
        return error;
      }
    })())).toBe(false);
  });

  it('serves the companies turned away in the order they came: with three, none waits for ever', async () => {
    const gate = new ContractImportGate(() => 1_000_000);
    let finish!: () => void;
    const read = (company: string) => gate.alone(company, () => new Promise<void>((resolve) => (finish = resolve)));

    const a = read('A');
    await expect(gate.alone('B', async () => 'x')).rejects.toMatchObject(busy);
    await expect(gate.alone('C', async () => 'x')).rejects.toMatchObject(busy);
    finish();
    await a;

    // A and C come back first: B, turned away before C, goes first.
    await expect(gate.alone('A', async () => 'x')).rejects.toMatchObject(busy);
    await expect(gate.alone('C', async () => 'x')).rejects.toMatchObject(busy);
    await expect(gate.alone('B', async () => 'B reads')).resolves.toBe('B reads');
    await expect(gate.alone('A', async () => 'x')).rejects.toMatchObject(busy);
    await expect(gate.alone('C', async () => 'C reads')).resolves.toBe('C reads');
    await expect(gate.alone('A', async () => 'A reads')).resolves.toBe('A reads');
  });

  it('keeps a place in line ten seconds at most: a company that does not come back holds nobody up', async () => {
    let now = 1_000_000;
    const gate = new ContractImportGate(() => now);
    let finish!: () => void;
    const a = gate.alone('A', () => new Promise<void>((resolve) => (finish = resolve)));
    await expect(gate.alone('B', async () => 'x')).rejects.toMatchObject(busy);
    finish();
    await a;

    await expect(gate.alone('A', async () => 'x')).rejects.toMatchObject(busy);
    now += IMPORT_TURN_MS + 1;
    await expect(gate.alone('A', async () => 'A reads')).resolves.toBe('A reads');
  });
});
