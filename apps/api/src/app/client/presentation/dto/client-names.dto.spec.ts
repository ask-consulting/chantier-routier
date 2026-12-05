import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ClientType } from '@chantia/shared';
import { CreateClientDto } from './create-client.dto';
import { UpdateClientDto } from './update-client.dto';

const errorsOn = (type: new () => object, body: object): string[] =>
  validateSync(plainToInstance(type, body)).flatMap(function walk(error): string[] {
    return error.children?.length ? error.children.flatMap(walk).map((path) => `${error.property}.${path}`) : [error.property];
  });
const RLO = '\u202E';
const ALM = '\u061C';
const LS = '\u2028';

describe('a client’s names, address and contacts', () => {
  const person = { type: ClientType.INDIVIDUAL, firstName: 'Amel', lastName: 'Ben Salah' };

  it('take Arabic or Latin letters, and a blank optional name as before — the client makes it none', () => {
    expect(errorsOn(CreateClientDto, { ...person, firstName: 'آمال' })).toEqual([]);
    expect(errorsOn(CreateClientDto, { type: ClientType.LEGAL_ENTITY, legalName: 'Société Sud — شركة الجنوب', firstName: '' })).toEqual([]);
  });

  it('refuse what hides or turns the text around, in every name a company reads', () => {
    expect(errorsOn(CreateClientDto, { ...person, lastName: `Ben${RLO}Salah` })).toEqual(['lastName']);
    expect(errorsOn(CreateClientDto, { type: ClientType.LEGAL_ENTITY, legalName: `Sud${ALM}` })).toEqual(['legalName']);
    expect(errorsOn(UpdateClientDto, { firstName: `A${LS}B` })).toEqual(['firstName']);
    expect(errorsOn(CreateClientDto, { ...person, billingAddress: { city: `Sfax${RLO}` } })).toEqual(['billingAddress.city']);
    expect(
      errorsOn(CreateClientDto, { ...person, contacts: [{ lastName: `Trabelsi${ALM}`, position: 'Chef', isPrimary: true }] }),
    ).toEqual(['contacts.0.lastName']);
  });

  it('want a contact’s last name that says something', () => {
    expect(errorsOn(CreateClientDto, { ...person, contacts: [{ lastName: '   ', isPrimary: true }] })).toEqual(['contacts.0.lastName']);
  });
});
