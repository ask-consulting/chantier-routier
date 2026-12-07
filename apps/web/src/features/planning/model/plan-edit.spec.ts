import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { ApiError } from '@/shared/api/http-client';
import ar from '../../../../messages/ar.json';
import { editErrorKey, linesBelow } from './plan-edit';

const node = (children: { children: unknown[] }[] = []) => ({ children });

describe('the planning edit model (docs/22)', () => {
  it('counts the lines a deletion takes under the line, at every level', () => {
    expect(linesBelow(node())).toBe(0);
    expect(linesBelow(node([node(), node([node(), node()])]))).toBe(4);
  });

  it('says a label refused whatever the DTO calls it, and reads the planning again for a shape that no longer fits', () => {
    const refused = (status: number, field: string, code: string) => new ApiError(status, 'x', [{ field, code, message: 'x' }]);
    expect(editErrorKey(refused(400, 'label', 'form.errors.label.matches'))).toBe('label');
    expect(editErrorKey(refused(400, 'label', 'form.errors.invalid'))).toBe('label');
    expect(editErrorKey(refused(409, 'parentId', 'form.errors.taskInUse'))).toBe('taskInUse');
    expect(editErrorKey(refused(409, 'id', 'form.errors.taskHasRecords'))).toBe('hasRecords');
    expect(editErrorKey(refused(409, 'worksiteId', 'form.errors.worksiteCompleted'))).toBe('completed');
    expect(editErrorKey(refused(400, 'afterId', 'form.errors.afterNotSibling'))).toBe('changed');
    expect(editErrorKey(new ApiError(404, 'x'))).toBe('changed');
    expect(editErrorKey(new Error('x'))).toBe('failed');
  });

  it('counts the lines in Arabic with each of its plural forms', () => {
    const t = createTranslator({ locale: 'ar', messages: ar, namespace: 'planning.edit' });
    const say = (below: number) => t('deleteTree', { label: 'X', below, total: below + 1 });
    // one, two, few (3–10), many (11–99), other (100…): each its own words.
    expect(say(1)).toContain('السطر اللي تحتها');
    expect(say(2)).toContain('السطرين اللي تحتها');
    expect(say(3)).toContain('سطور اللي تحتها');
    expect(say(11)).toContain('سطر اللي تحتها');
    expect(say(100)).toContain('سطر اللي تحتها');
    expect(new Set([1, 2, 3, 11, 100].map(say)).size).toBe(5);
  });
});
