import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength } from 'class-validator';

/**
 * What a text shown to others may not hold: control characters, the line and
 * paragraph separators U+2028-2029, and the bidirectional marks that turn
 * text around on screen — U+061C, U+200E-200F, U+202A-202E, U+2066-2069. The
 * same set as `PersonName`'s.
 */
const ONE_LINE = /^[^\p{Cc}\u061C\u200E\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]*$/u;
/** The same, but line breaks and tabs stay: a reason or a note may run over lines. */
const LINES = /^(?:[\t\n\r]|[^\p{Cc}\u061C\u200E\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069])*$/u;

/**
 * A text typed by one person and read by others — a reason, a note, a name
 * that is not a person's: a string of at most `max`, nothing hidden that
 * would make it read as something else. `required`: not only spaces.
 * Only the checks: each DTO keeps its own `@ApiProperty` and `@IsOptional`.
 */
export const PlainText = (options: { max: number; multiline?: boolean; required?: boolean }): PropertyDecorator =>
  applyDecorators(
    IsString(),
    ...(options.required ? [Matches(/\S/u, { message: '$property must not be blank' })] : []),
    MaxLength(options.max),
    Matches(options.multiline ? LINES : ONE_LINE, {
      message: '$property must not contain control or text-direction characters',
    }),
  );
