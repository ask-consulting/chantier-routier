import { describe, expect, it } from 'vitest';
import type { IWorksiteTask } from '@chantia/shared';
import { ApiError } from '@/shared/api/http-client';
import { formatQuantity, leafTasks, refusal, stretchOnLine } from './contract-display';

const node = (id: string, children: IWorksiteTask[] = []): IWorksiteTask =>
  ({ id, label: id.toUpperCase(), children }) as unknown as IWorksiteTask;

describe('contract display', () => {
  it('writes a quantity in the reading language, Latin digits in Arabic too', () => {
    expect(formatQuantity(1234.5, 'fr')).toBe('1 234,5');
    expect(formatQuantity(1234.567, 'ar')).toMatch(/^1.234.567$/);
  });

  it('lists the lowest lines with where they sit', () => {
    const lines = leafTasks([node('p', [node('t', [node('s')]), node('alone')])]);
    expect(lines.map((line) => [line.task.id, line.path])).toEqual([
      ['s', 'P › T › S'],
      ['alone', 'P › ALONE'],
    ]);
  });

  it('gives each its phase, to list it under, and the rest of its path to name it by (#315)', () => {
    const lines = leafTasks([node('p', [node('t', [node('s')]), node('alone')]), node('bare')]);
    expect(lines.map((line) => [line.phase, line.within])).toEqual([
      [{ id: 'p', label: 'P' }, 'T › S'],
      [{ id: 'p', label: 'P' }, 'ALONE'],
      // A phase with nothing under it is its own line, under no heading.
      [null, 'BARE'],
    ]);
  });

  it('says why, when the API said so in words this screen knows', () => {
    const refused = new ApiError(409, 'x', [{ field: 'f', code: 'form.errors.shareMeasured', message: 'x' }]);
    expect(refusal(refused, () => true)).toBe('shareMeasured');
    expect(refusal(refused, () => false)).toBeNull();
    expect(refusal(new Error('x'), () => true)).toBeNull();
  });
});

describe('stretchOnLine', () => {
  const extent = { startM: 1000, endM: 3000 };

  it('places a stretch in percent of the line', () => {
    expect(stretchOnLine({ startM: 1500, endM: 2000 }, extent)).toEqual({ left: 25, width: 25 });
  });

  it('keeps what lies beyond the line on it', () => {
    expect(stretchOnLine({ startM: 0, endM: 1500 }, extent)).toEqual({ left: 0, width: 25 });
  });

  it('draws a stretch too short to see a sliver wide', () => {
    expect(stretchOnLine({ startM: 2000, endM: 2001 }, extent).width).toBe(0.5);
  });

  it('draws on a line of no length', () => {
    expect(stretchOnLine({ startM: 0, endM: 0 }, { startM: 0, endM: 0 })).toEqual({ left: 0, width: 0.5 });
  });
});

describe('a contract quantity in Arabic (testeur)', () => {
  it('« 1 200 », never « 1.200 » read as one point two — as amounts, in both languages', () => {
    for (const locale of ['fr', 'ar'] as const) {
      expect(formatQuantity(1200, locale)).toBe('1\u202f200');
      expect(formatQuantity(1.2, locale)).toBe('1,2');
    }
  });
});
