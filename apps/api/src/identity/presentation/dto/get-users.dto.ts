import { ApiPropertyOptional } from '@nestjs/swagger';
import { PageNumber } from '@shared/validation/page-number';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { UserRole } from '@chantia/shared';

export const USER_SORT_FIELDS = ['lastName', 'firstName', 'email', 'role', 'active', 'createdAt'] as const;

/** The most rows one page of this list may ask for. */
const PAGE_SIZE_MAX = 100;

export class GetUsersDto {
  @PageNumber()
  page?: number;

  /** At most a hundred rows a page: with `page`, the offset stays a number the database takes. */
  @ApiPropertyOptional({ minimum: 1, maximum: PAGE_SIZE_MAX, default: 20 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGE_SIZE_MAX)
  @IsOptional()
  limit?: number;

  @ApiPropertyOptional({ description: 'Disable pagination and return all rows' })
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  @IsOptional()
  paginated?: boolean;

  @ApiPropertyOptional({ description: 'Free-text search on first name, last name, email' })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({ enum: UserRole })
  @IsEnum(UserRole)
  @IsOptional()
  role?: UserRole;

  @ApiPropertyOptional()
  @Transform(({ value }) => (value === undefined ? undefined : value === 'true' || value === true))
  @IsBoolean()
  @IsOptional()
  active?: boolean;

  /** A list, not any column: the person's password, or a relation, is no sort key. */
  @ApiPropertyOptional({ enum: USER_SORT_FIELDS })
  @IsIn(USER_SORT_FIELDS)
  @IsOptional()
  sortField?: (typeof USER_SORT_FIELDS)[number];

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsEnum(['asc', 'desc'])
  @IsOptional()
  sortOrder?: 'asc' | 'desc';
}
