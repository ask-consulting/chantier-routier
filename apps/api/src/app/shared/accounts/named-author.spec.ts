import { UnauthorizedException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { namedAuthor, UNNAMED_AUTHOR } from './named-author';

const directory = (names: { id: string; firstName: string; lastName: string }[]) => ({
  activeNames: vi.fn(async (ids: readonly string[]) => names.filter((name) => ids.includes(name.id))),
});

describe('namedAuthor', () => {
  it('labels an author by the name the company sees, asked of the directory for that account alone', async () => {
    const accounts = directory([{ id: 'u-1', firstName: 'Amel', lastName: 'Ben Salah' }]);
    await expect(namedAuthor(accounts, 'u-1')).resolves.toEqual({ id: 'u-1', label: 'Amel Ben Salah' });
    expect(accounts.activeNames).toHaveBeenCalledWith(['u-1']);
  });

  it('keeps a neutral label for an account that shows no name — never its email', async () => {
    await expect(namedAuthor(directory([{ id: 'u-3', firstName: ' ', lastName: '' }]), 'u-3')).resolves.toEqual({
      id: 'u-3',
      label: UNNAMED_AUTHOR,
    });
  });

  it('lets an account no longer active write nothing', async () => {
    await expect(namedAuthor(directory([]), 'gone')).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
