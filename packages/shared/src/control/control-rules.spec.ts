import { describe, expect, it } from 'vitest';
import { ControlResult } from '../enums/control.enums';
import { CONTROL_RESULT_LABELS } from '../enums/control.labels';
import { CONTROL_CHECKED_AT_BACK_DAYS, CONTROL_COMMENT_MAX, CONTROL_PHOTOS_MAX, CONTROL_PHOTOS_MIN, isControlCheckBody } from './control-rules';

const photo = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const body = (over: Record<string, unknown> = {}) => ({
  result: ControlResult.ACCEPTED,
  comment: null,
  photoFileIds: [photo(1)],
  checkedAt: '2026-12-07T09:30:00+01:00',
  clientId: '11111111-1111-4111-8111-111111111111',
  ...over,
});

describe('the bounds of a check', () => {
  it('are fixed', () => {
    expect({ CONTROL_COMMENT_MAX, CONTROL_PHOTOS_MIN, CONTROL_PHOTOS_MAX, CONTROL_CHECKED_AT_BACK_DAYS }).toEqual({
      CONTROL_COMMENT_MAX: 500,
      CONTROL_PHOTOS_MIN: 1,
      CONTROL_PHOTOS_MAX: 6,
      CONTROL_CHECKED_AT_BACK_DAYS: 8,
    });
  });

  it('name every result in both languages', () => {
    for (const result of Object.values(ControlResult)) {
      expect(CONTROL_RESULT_LABELS[result].fr).not.toBe('');
      expect(CONTROL_RESULT_LABELS[result].ar).not.toBe('');
    }
  });
});

describe('isControlCheckBody', () => {
  it('takes an accepted check with a photo and no comment', () => {
    expect(isControlCheckBody(body())).toBe(true);
  });

  it('wants a comment that says something on a refused check', () => {
    expect(isControlCheckBody(body({ result: ControlResult.REFUSED }))).toBe(false);
    expect(isControlCheckBody(body({ result: ControlResult.REFUSED, comment: ' \u200B ' }))).toBe(false);
    expect(isControlCheckBody(body({ result: ControlResult.REFUSED, comment: 'Compactage insuffisant' }))).toBe(true);
  });

  it('bounds the comment', () => {
    expect(isControlCheckBody(body({ comment: 'x'.repeat(CONTROL_COMMENT_MAX) }))).toBe(true);
    expect(isControlCheckBody(body({ comment: 'x'.repeat(CONTROL_COMMENT_MAX + 1) }))).toBe(false);
  });

  it('wants one to six distinct photos', () => {
    expect(isControlCheckBody(body({ photoFileIds: [] }))).toBe(false);
    expect(isControlCheckBody(body({ photoFileIds: [1, 2, 3, 4, 5, 6].map(photo) }))).toBe(true);
    expect(isControlCheckBody(body({ photoFileIds: [1, 2, 3, 4, 5, 6, 7].map(photo) }))).toBe(false);
    expect(isControlCheckBody(body({ photoFileIds: [photo(1), photo(1)] }))).toBe(false);
    expect(isControlCheckBody(body({ photoFileIds: ['not-an-id'] }))).toBe(false);
  });

  it('wants a result, a date and a clientId', () => {
    expect(isControlCheckBody(body({ result: 'maybe' }))).toBe(false);
    expect(isControlCheckBody(body({ checkedAt: 'yesterday' }))).toBe(false);
    expect(isControlCheckBody(body({ clientId: undefined }))).toBe(false);
    expect(isControlCheckBody(null)).toBe(false);
    expect(isControlCheckBody([body()])).toBe(false);
  });
});
