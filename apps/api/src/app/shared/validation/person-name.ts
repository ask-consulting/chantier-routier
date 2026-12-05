import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

/** The longest first or last name kept. */
export const PERSON_NAME_MAX = 100;

/**
 * What a name may not hold: control characters (NUL and line breaks among
 * them) and the bidirectional marks that turn text around on screen —
 * U+200E-200F, U+202A-202E, U+2066-2069. A name is read by every company the
 * person works for: it must show as what it is, in Arabic or Latin letters.
 */
const NOTHING_HIDDEN = /^[^\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]*$/u;

/**
 * A person's first or last name (#132): a letter at least, at most
 * `PERSON_NAME_MAX`, and nothing hidden. For every DTO that sets one.
 */
export const PersonName = (options: { optional?: boolean; example?: string } = {}): PropertyDecorator =>
  applyDecorators(
    ...(options.optional
      ? [ApiPropertyOptional({ example: options.example, maxLength: PERSON_NAME_MAX }), IsOptional()]
      : [ApiProperty({ example: options.example, maxLength: PERSON_NAME_MAX })]),
    IsString(),
    Matches(/\S/u, { message: '$property must not be blank' }),
    MaxLength(PERSON_NAME_MAX),
    Matches(NOTHING_HIDDEN, {
      message: '$property must not contain control or text-direction characters',
    }),
  );
