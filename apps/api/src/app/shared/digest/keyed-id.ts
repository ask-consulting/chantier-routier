import { createHash } from 'node:crypto';

/**
 * The id of a row created under a client's key: always the same for the same
 * kind of row, company and key — a name-based UUID (version 5 layout). A
 * second creation under the key then meets the primary key, with no column of
 * its own to hold the key. `kind` keeps two tables' ids apart.
 */
export function keyedId(kind: string, organizationId: string, clientId: string): string {
  const hash = createHash('sha1').update(JSON.stringify([kind, organizationId, clientId])).digest();
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  return hash.toString('hex', 0, 16).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
