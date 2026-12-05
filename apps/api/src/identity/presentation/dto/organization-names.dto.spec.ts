import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { UpdateOrganizationDto } from './organization.dto';
import { RegisterDto } from './register.dto';

const RLO = '\u202E';
const ALM = '\u061C';

const wrong = async (Dto: new () => object, body: object): Promise<string[]> =>
  (await validate(plainToInstance(Dto, body))).map((error) => error.property).sort();

/** The company's name and details are read by every account and every outside party: nothing hidden in them. */
describe('the company’s name and details', () => {
  it('take Arabic and Latin text', async () => {
    expect(await wrong(UpdateOrganizationDto, { name: 'شركة الأشغال', legalName: 'ELLOUZE Construction SARL', address: '12 rue de Sfax' })).toEqual([]);
  });

  it('refuse a text-direction mark or a control character in every field', async () => {
    expect(
      await wrong(UpdateOrganizationDto, {
        name: `ELLOUZE${RLO}`,
        legalName: `SARL${ALM}`,
        taxId: '1234567\u0000',
        address: 'Sfax\nTunis',
        phone: '+216\u2066',
      }),
    ).toEqual(['address', 'legalName', 'name', 'phone', 'taxId']);
  });

  it('keep clearing what may be cleared, and refuse a blank name', async () => {
    expect(await wrong(UpdateOrganizationDto, { legalName: null, address: null, phone: null, taxId: null })).toEqual([]);
    expect(await wrong(UpdateOrganizationDto, { name: '   ' })).toEqual(['name']);
  });

  it('at registration too', async () => {
    const valid = { organizationName: 'ELLOUZE construction', email: 'admin@example.tn', password: 'x'.repeat(12), firstName: 'Amel', lastName: 'Ben Salah' };
    expect(await wrong(RegisterDto, valid)).toEqual([]);
    expect(await wrong(RegisterDto, { ...valid, organizationName: `ELLOUZE${RLO}` })).toEqual(['organizationName']);
  });
});
