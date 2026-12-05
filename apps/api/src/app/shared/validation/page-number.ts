import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * The furthest page a list may be asked for. Far past any real list, and
 * low enough that the offset it makes stays a number the database takes:
 * without it, `page=1e18` reaches the query and answers 500.
 */
export const PAGE_MAX = 10_000;

/** A list's `page` query parameter: optional, from 1 to `PAGE_MAX`. */
export const PageNumber = (): PropertyDecorator =>
  applyDecorators(
    ApiPropertyOptional({ minimum: 1, maximum: PAGE_MAX, default: 1 }),
    Type(() => Number),
    IsInt(),
    Min(1),
    Max(PAGE_MAX),
    IsOptional(),
  );

/** The most rows a page of a list may carry. */
export const PAGE_SIZE_MAX = 100;

/**
 * A list's `limit` query parameter: optional, from 1 to `PAGE_SIZE_MAX`.
 * Unbounded, `limit=1e18` makes an offset the database refuses — a 500 —
 * and a page that would load everything. The default stays the DTO's own.
 */
export const PageSize = (defaultSize = 20): PropertyDecorator =>
  applyDecorators(
    ApiPropertyOptional({ minimum: 1, maximum: PAGE_SIZE_MAX, default: defaultSize }),
    Type(() => Number),
    IsInt(),
    Min(1),
    Max(PAGE_SIZE_MAX),
    IsOptional(),
  );
