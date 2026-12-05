import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ContractImportGate, IMPORT_RATE, IMPORT_TURN_MS } from './contract-import.gate';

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

  it('takes turns: a company turned away during a read goes before the one that read', async () => {
    let now = 1_000_000;
    const gate = new ContractImportGate(() => now);
    let finish!: () => void;
    const first = gate.alone('org-1', () => new Promise<void>((resolve) => (finish = resolve)));
    await expect(gate.alone('org-2', async () => 'meanwhile')).rejects.toMatchObject(busy);
    finish();
    await first;

    await expect(gate.alone('org-1', async () => 'again')).rejects.toMatchObject(busy);
    await expect(gate.alone('org-2', async () => 'its turn')).resolves.toBe('its turn');
    await expect(gate.alone('org-1', async () => 'then')).resolves.toBe('then');

    // A turn not taken lapses: nobody is held back for long.
    const second = gate.alone('org-1', () => new Promise<void>((resolve) => (finish = resolve)));
    await expect(gate.alone('org-3', async () => 'meanwhile')).rejects.toMatchObject(busy);
    finish();
    await second;
    now += IMPORT_TURN_MS + 1;
    await expect(gate.alone('org-1', async () => 'later')).resolves.toBe('later');
  });
});
