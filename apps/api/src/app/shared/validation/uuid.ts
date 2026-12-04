import { ParseUUIDPipe } from '@nestjs/common';
import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsUUID, ValidationOptions } from 'class-validator';

/**
 * A UUID as the database returns it: lower-cased. Postgres compares UUIDs
 * whatever their case, the code compares strings — so an id that came in as
 * `A1B2…` would match a row and still differ from its id. Lower-cased on the
 * way in, everywhere, the two never disagree.
 */
const lower = (value: unknown): unknown =>
  typeof value === 'string' ? value.toLowerCase() : Array.isArray(value) ? value.map(lower) : value;

/** `@IsUUID`, lower-casing the value first (each item of an array too). */
export function IsUuid(options?: ValidationOptions): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }) => lower(value)),
    IsUUID('all', options),
  ) as PropertyDecorator;
}

/** `ParseUUIDPipe` for route parameters, handing on the id lower-cased. */
export class UuidPipe extends ParseUUIDPipe {
  override async transform(value: string, metadata: Parameters<ParseUUIDPipe['transform']>[1]): Promise<string> {
    return (await super.transform(value, metadata)).toLowerCase();
  }
}
