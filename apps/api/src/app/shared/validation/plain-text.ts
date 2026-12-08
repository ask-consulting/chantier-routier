import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength } from 'class-validator';
import { LINE_SEPARATORS, SOMETHING_SAID, TEXT_DIRECTION_MARKS } from '@chantia/shared';

/**
 * What a text shown to others may not hold: control characters, the line and
 * paragraph separators U+2028-2029, and the bidirectional marks that turn
 * text around on screen — U+061C, U+200E-200F, U+202A-202E, U+2066-2069. The
 * same set as `PersonName`'s, from `@chantia/shared`, where the import's
 * cleaner takes out the same set.
 */
export { LINE_SEPARATORS, TEXT_DIRECTION_MARKS };

const ONE_LINE = new RegExp(String.raw`^[^\p{Cc}` + TEXT_DIRECTION_MARKS + LINE_SEPARATORS + ']*$', 'u');
/** The same, but line breaks and tabs stay: a reason or a note may run over lines. */
const LINES = new RegExp(String.raw`^(?:[\t\n\r]|[^\p{Cc}` + TEXT_DIRECTION_MARKS + LINE_SEPARATORS + '])*$', 'u');

/**
 * A text typed by one person and read by others — a reason, a note, a name
 * that is not a person's: a string of at most `max`, nothing hidden that
 * would make it read as something else. `required`: it says something — at
 * least one letter or digit that shows, not only spaces or invisible marks.
 * Only the checks: each DTO keeps its own `@ApiProperty` and `@IsOptional`.
 */
export const PlainText = (options: { max: number; multiline?: boolean; required?: boolean }): PropertyDecorator =>
  applyDecorators(
    IsString(),
    ...(options.required ? [Matches(SOMETHING_SAID, { message: '$property must not be blank' })] : []),
    MaxLength(options.max),
    Matches(options.multiline ? LINES : ONE_LINE, {
      message: '$property must not contain control or text-direction characters',
    }),
  );
