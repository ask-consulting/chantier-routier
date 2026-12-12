import type { SafetyTalkKeys } from './safety-talk.port';

const SHAPE = /^(\d{4}-\d{2}-\d{2})\|(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Opaque to the client: base64url of `<day>|<instant>|<id>`, the order's three keys — a page ending inside a day loses nothing of it. */
export function encodeTalkCursor(keys: SafetyTalkKeys): string {
  return Buffer.from(`${keys.heldOn}|${keys.createdAt.toISOString()}|${keys.id}`, 'utf8').toString('base64url');
}

/** The cursor read back, or null for anything the API did not make — never a partial reading. */
export function decodeTalkCursor(text: string): SafetyTalkKeys | null {
  const match = text.length > 120 ? null : SHAPE.exec(Buffer.from(text, 'base64url').toString('utf8'));
  if (!match) {
    return null;
  }
  const keys = { heldOn: match[1]!, createdAt: new Date(match[2]!), id: match[3]! };
  const day = new Date(`${keys.heldOn}T00:00:00.000Z`);
  // Only the API's own spelling: a date that rolled over (2026-02-30), or another encoding of the same bytes, is not one.
  const real = !Number.isNaN(keys.createdAt.getTime()) && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(keys.heldOn);
  return real && encodeTalkCursor(keys) === text ? keys : null;
}
