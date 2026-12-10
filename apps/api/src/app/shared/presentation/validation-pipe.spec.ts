import { ArgumentMetadata } from '@nestjs/common';
import { IsInt } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ValidationException } from './exceptions/validation.exception';
import { validationPipe } from './validation-pipe';

class Body {
  @IsInt()
  version!: number;
}
const metadata: ArgumentMetadata = { type: 'body', metatype: Body };

describe('validationPipe', () => {
  it('names a field refused by its own name and its rule’s code', async () => {
    const refused = await validationPipe()
      .transform({ version: 'x' }, metadata)
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ValidationException);
    expect((refused as ValidationException).getResponse()).toMatchObject({ errors: [{ field: 'version', code: 'form.errors.version.isInt' }] });
  });

  it('refuses a field the body does not declare, and transforms the rest', async () => {
    await expect(validationPipe().transform({ version: 1, extra: true }, metadata)).rejects.toMatchObject({ response: { errors: [{ field: 'extra', code: 'form.errors.extra.whitelistValidation' }] } });
    expect(await validationPipe().transform({ version: 1 }, metadata)).toBeInstanceOf(Body);
  });
});
