import { ApiPropertyOptional } from '@nestjs/swagger';
import { PageNumber, PageSize } from '@shared/validation/page-number';
import { IsEnum, IsOptional, IsString } from 'class-validator';
import { InvitationStatus } from '@chantia/shared';

/**
 * What the invitations screen may ask for.
 *
 * No `organizationId`: it comes from the caller's token, and a request that
 * could name a tenant would be a request that could name somebody else's.
 */
export class GetInvitationsDto {
  @PageNumber()
  page?: number;

  @PageSize()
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
