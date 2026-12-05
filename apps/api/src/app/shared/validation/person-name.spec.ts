import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { PersonName } from './person-name';

class Named {
  @PersonName()
  name!: string;
}

class MaybeNamed {
  @PersonName({ optional: true })
  name?: string;
}

const refused = async (name: unknown, Dto: new () => object = Named) =>
  (await validate(plainToInstance(Dto, { name }))).length > 0;

describe('@PersonName()', () => {
  it('takes names in Arabic or Latin letters, accents, hyphens and spaces', async () => {
    expect(await refused('محمد الصالح')).toBe(false);
    expect(await refused('Ben Salah-Trabelsi')).toBe(false);
    expect(await refused('Hélène')).toBe(false);
  });

  it('refuses a mark that turns the text around on screen', async () => {
    expect(await refused('Ali\u202Eazza')).toBe(true);
    for (const mark of ['\u061C', '\u200E', '\u200F', '\u202A', '\u202D', '\u2066', '\u2069']) {
      expect(await refused(`Ali${mark}`)).toBe(true);
    }
  });

  it('refuses control characters: NUL, line breaks, tabs', async () => {
    expect(await refused('Ali\u0000')).toBe(true);
    expect(await refused('Ali\nBen')).toBe(true);
    expect(await refused('Ali\r')).toBe(true);
    expect(await refused('Ali\tBen')).toBe(true);
    // Not control characters, but they break a line as \n does.
    expect(await refused('Ali\u2028Ben')).toBe(true);
    expect(await refused('Ali\u2029Ben')).toBe(true);
  });

  it('refuses a blank name or one too long', async () => {
    expect(await refused('   ')).toBe(true);
    expect(await refused('a'.repeat(101))).toBe(true);
    expect(await refused('a'.repeat(100))).toBe(false);
  });

  it('may be left out when optional — never blank', async () => {
    expect(await refused(undefined, MaybeNamed)).toBe(false);
    expect(await refused(' ', MaybeNamed)).toBe(true);
    expect(await refused(undefined)).toBe(true);
  });
});
