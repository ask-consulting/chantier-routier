/** Where a page of the feed stopped: the last event's instant and id, the order's two keys. */
export interface ActivityCursor {
  occurredAt: Date;
  id: string;
}

const SHAPE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Opaque to the client: base64url of `<instant>|<id>`. */
export function encodeActivityCursor(cursor: ActivityCursor): string {
  return Buffer.from(`${cursor.occurredAt.toISOString()}|${cursor.id}`, 'utf8').toString('base64url');
}

/** The cursor read back, or null for anything the API did not make — never a partial reading. */
export function decodeActivityCursor(text: string): ActivityCursor | null {
  if (text.length > 120 || !/^[A-Za-z0-9_-]+$/.test(text)) {
    return null;
  }
  const match = SHAPE.exec(Buffer.from(text, 'base64url').toString('utf8'));
  if (!match) {
    return null;
  }
  const cursor = { occurredAt: new Date(match[1]!), id: match[2]! };
  // Only the API's own spelling: a date that rolled over (2026-02-30), or another encoding of the same bytes, is not one.
  return !Number.isNaN(cursor.occurredAt.getTime()) && encodeActivityCursor(cursor) === text ? cursor : null;
}
