import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { UserRole } from '@chantia/shared';
import { PersonSharedException } from '../../src/identity/domain/exceptions/identity.exceptions';
import { harness } from './harness';

/**
 * One person, an account in each of two companies — with the real tenant
 * filter. What concerns the person must see both accounts, though each request
 * runs as one company: the filter would hide the other.
 */
describe('a person with accounts in two companies', () => {
  const h = harness();
  afterAll(() => h.base.$disconnect());

  /** Company A's account, then a second account of the same person in company B (as PR 2b will make). */
  async function personInTwoCompanies() {
    const a = await h.company([{ role: UserRole.ADMIN }, { role: UserRole.FOREMAN }]);
    const b = await h.company([{ role: UserRole.ADMIN }]);
    const atA = a.accounts[1]!;
    const { personId } = await h.base.user.findUniqueOrThrow({ where: { id: atA.id }, select: { personId: true } });
    const atB = randomUUID();
    await h.base.user.create({
      data: { id: atB, organizationId: b.organizationId, personId, role: UserRole.WORKER, active: true },
    });
    return { a, b, personId, atA, atB };
  }

  it('lists every account of the person from either company — so a new password closes both', async () => {
    const { a, b, atA, atB } = await personInTwoCompanies();

    await expect(h.as(a.organizationId, () => h.users.accountIdsOfPerson(atA.id))).resolves.toEqual(
      expect.arrayContaining([atA.id, atB]),
    );
    await expect(h.as(b.organizationId, () => h.users.accountIdsOfPerson(atB))).resolves.toHaveLength(2);
  });

  it('lets neither company rename a person the other also has', async () => {
    const { a, personId, atA } = await personInTwoCompanies();

    await expect(h.as(a.organizationId, () => h.users.change(atA.id, { lastName: 'Renommé' }))).rejects.toBeInstanceOf(
      PersonSharedException,
    );
    const person = await h.base.person.findUniqueOrThrow({ where: { id: personId } });
    expect(person.lastName).not.toBe('Renommé');
  });

  it('keeps the person when one company deletes its account, and removes them with the last', async () => {
    const { a, b, personId, atA, atB } = await personInTwoCompanies();

    await h.as(a.organizationId, () => h.users.delete(atA.id));
    expect(await h.base.person.findUnique({ where: { id: personId } })).not.toBeNull();
    expect(await h.base.user.findUnique({ where: { id: atB } })).not.toBeNull();

    await h.as(b.organizationId, () => h.users.delete(atB));
    expect(await h.base.person.findUnique({ where: { id: personId } })).toBeNull();
  });
});
