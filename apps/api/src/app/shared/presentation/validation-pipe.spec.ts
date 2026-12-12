import { ArgumentMetadata } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMinSize, IsArray, IsInt, IsOptional, Max, ValidateNested } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { ValidationException } from './exceptions/validation.exception';
import { MAX_FIELD_ERRORS, validationPipe } from './validation-pipe';

class Body {
  @IsInt()
  version!: number;
}
class Size {
  @IsInt()
  width!: number;
}
class Line {
  @Max(10)
  quantity!: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => Size)
  size?: Size;
}
class Order {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => Line)
  lines!: Line[];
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

  const refusedLines = async (lines: unknown) => {
    const refused = await validationPipe()
      .transform({ lines }, { type: 'body', metatype: Order })
      .catch((error: unknown) => error);
    return (refused as ValidationException).errors.map((error) => [error.field, error.code]);
  };

  it('names a field of a line by the line’s index, every line refused', async () => {
    expect(await refusedLines([{ quantity: 1 }, { quantity: 100 }, { quantity: 1, size: { width: 'x' } }, { quantity: 1, extra: true }])).toEqual([
      ['lines.1.quantity', 'form.errors.quantity.max'],
      ['lines.2.size.width', 'form.errors.width.isInt'],
      ['lines.3.extra', 'form.errors.extra.whitelistValidation'],
    ]);
  });

  it('names the list itself when the list is refused, and a line that is no line by its index', async () => {
    expect(await refusedLines([])).toEqual([['lines', 'form.errors.lines.arrayMinSize']]);
    expect(await refusedLines('x')).toEqual([['lines', expect.stringMatching(/^form\.errors\.lines\./)]]);
    expect(await refusedLines([{ quantity: 1 }, 'x'])).toEqual([['lines.1', 'form.errors.lines.nestedValidation']]);
  });

  it(`lists ${MAX_FIELD_ERRORS} errors at most`, async () => {
    const all = await refusedLines(Array.from({ length: 1_000 }, () => ({ quantity: 100 })));
    expect(all).toHaveLength(MAX_FIELD_ERRORS);
    expect(all.at(-1)).toEqual([`lines.${MAX_FIELD_ERRORS - 1}.quantity`, 'form.errors.quantity.max']);
  });
});
