import { createHash } from 'node:crypto';

/** JSON with every object's keys sorted, at every depth: the same value, the same text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * The digest a replay is recognised by: SHA-256 of a request as sent, in a
 * canonical form — the same request sent twice gives the same digest, whatever
 * the order of its keys.
 */
export function digestOf(request: unknown): string {
  return createHash('sha256').update(canonicalJson(request)).digest('hex');
}
