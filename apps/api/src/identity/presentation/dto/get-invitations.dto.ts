import { ApiPropertyOptional } from '@nestjs/swagger';
import { PageNumber } from '@shared/validation/page-number';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { InvitationStatus } from '@chantia/shared';

/**
 * What the invitations screen may ask for.
 *
 * No `organizationId`: it comes from the caller's token, and a request that
 * could name a tenant would be a request that could name somebody else's.
 */
/** The most rows one page of this list may ask for. */
const PAGE_SIZE_MAX = 100;

export class GetInvitationsDto {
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

  @ApiPropertyOptional({ description: 'Free-text search on first name, last name, email' })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({
    enum: InvitationStatus,
    description: 'Derived from the dates, not stored — see `invitationStatusOf`.',
  })
  @IsEnum(InvitationStatus)
  @IsOptional()
  status?: InvitationStatus;
}
