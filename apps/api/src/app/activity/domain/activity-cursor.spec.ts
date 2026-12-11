import { describe, expect, it } from 'vitest';
import { decodeActivityCursor, encodeActivityCursor } from './activity-cursor';

const ID = '0b6f3c1e-2d4a-4c5b-9e8f-7a6b5c4d3e2f';

describe('the feed’s cursor', () => {
  it('reads back what it wrote, to the millisecond', () => {
    const cursor = { occurredAt: new Date('2026-12-05T08:00:00.123Z'), id: ID };
    expect(decodeActivityCursor(encodeActivityCursor(cursor))).toEqual(cursor);
  });

  it.each([
    ['not base64url', 'a+b/c'],
    ['too long', 'A'.repeat(121)],
    ['another shape', Buffer.from('2026-12-05|x').toString('base64url')],
    ['a day that rolls over', Buffer.from(`2026-02-30T08:00:00.000Z|${ID}`).toString('base64url')],
    ['an id in capitals', Buffer.from(`2026-12-05T08:00:00.000Z|${ID.toUpperCase()}`).toString('base64url')],
    ['the empty text', ''],
  ])('reads nothing from %s', (_case, text) => {
    expect(decodeActivityCursor(text)).toBeNull();
  });
});
