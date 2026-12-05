import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { PAGE_MAX, PAGE_SIZE_MAX, PageNumber, PageSize } from './page-number';

class Query {
  @PageNumber()
  page?: number;
}

const errors = (page: unknown) => validateSync(plainToInstance(Query, { page })).length;

describe('PageNumber', () => {
  it('takes a page from 1 to the furthest one, or none', () => {
    expect(errors(undefined)).toBe(0);
    expect(errors('1')).toBe(0);
    expect(errors(String(PAGE_MAX))).toBe(0);
  });

  it('refuses a page past the furthest one, below 1, or not whole', () => {
    expect(errors(String(PAGE_MAX + 1))).toBe(1);
    expect(errors('1e18')).toBe(1);
    expect(errors('0')).toBe(1);
    expect(errors('1.5')).toBe(1);
    expect(errors('-1')).toBe(1);
    expect(errors('abc')).toBe(1);
    expect(errors('NaN')).toBe(1);
  });
});

class Sized {
  @PageSize()
  limit?: number;
}

const sizeErrors = (limit: unknown) => validateSync(plainToInstance(Sized, { limit })).length;

describe('PageSize', () => {
  it('takes a size from 1 to the largest page, or none', () => {
    expect(sizeErrors(undefined)).toBe(0);
    expect(sizeErrors('1')).toBe(0);
    expect(sizeErrors(String(PAGE_SIZE_MAX))).toBe(0);
  });

  it('refuses 0, past the largest page, and a size that would load everything', () => {
    expect(sizeErrors('0')).toBe(1);
    expect(sizeErrors(String(PAGE_SIZE_MAX + 1))).toBe(1);
    expect(sizeErrors('1e18')).toBe(1);
    expect(sizeErrors('-1')).toBe(1);
    expect(sizeErrors('abc')).toBe(1);
    expect(sizeErrors('NaN')).toBe(1);
  });
});
