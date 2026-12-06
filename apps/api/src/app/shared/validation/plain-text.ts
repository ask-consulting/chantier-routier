import { applyDecorators } from '@nestjs/common';
import { IsString, Matches, MaxLength } from 'class-validator';

/**
 * What a text shown to others may not hold: control characters, the line and
 * paragraph separators U+2028-2029, and the bidirectional marks that turn
 * text around on screen — U+061C, U+200E-200F, U+202A-202E, U+2066-2069. The
 * same set as `PersonName`'s. Exported as pieces of a class, written out —
 * never hidden — so that the import's cleaner takes out the same set.
 */
export const TEXT_DIRECTION_MARKS = String.raw`\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069`;
/** The line and paragraph separators, U+2028-2029: a line break by another name. */
export const LINE_SEPARATORS = String.raw`\u2028\u2029`;

const ONE_LINE = new RegExp(String.raw`^[^\p{Cc}` + TEXT_DIRECTION_MARKS + LINE_SEPARATORS + ']*$', 'u');
/** The same, but line breaks and tabs stay: a reason or a note may run over lines. */
const LINES = new RegExp(String.raw`^(?:[\t\n\r]|[^\p{Cc}` + TEXT_DIRECTION_MARKS + LINE_SEPARATORS + '])*$', 'u');

/**
 * The fillers that are letters to Unicode yet show nothing — U+115F, U+1160,
 * U+3164, U+FFA0 (Hangul fillers). Written out, never hidden.
 */
const BLANK_LETTERS = String.raw`\u115F\u1160\u3164\uFFA0`;
/** One letter or digit that shows: not a space, not a zero-width mark, not a filler. */
const SOMETHING_SAID = new RegExp(String.raw`(?![` + BLANK_LETTERS + String.raw`])[\p{L}\p{N}]`, 'u');

/** Whether a text says something: at least one letter or digit that shows. */
export function saysSomething(text: string): boolean {
  return SOMETHING_SAID.test(text);
}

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
