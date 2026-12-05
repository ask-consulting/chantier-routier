import { PersonName } from '@shared/validation/person-name';
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsOptional,
} from 'class-validator';
import { IUpdateUser, UserRole } from '@chantia/shared';
import { IsUuid } from '@shared/validation/uuid';

/**
 * Email is absent on purpose: it is the login identifier, and letting it change
 * would silently move an account's identity. Deleting and re-creating is the
 * explicit path.
 */
export class UpdateUserDto implements IUpdateUser {
  @PersonName({ optional: true })
  firstName?: string;

  @PersonName({ optional: true })
  lastName?: string;

  @ApiPropertyOptional({ enum: UserRole })
  @IsEnum(UserRole)
  @IsOptional()
  role?: UserRole;

  @ApiPropertyOptional({ description: 'Deactivating ends the account’s live sessions' })
  @IsBoolean()
  @IsOptional()
  active?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsUuid()
  @IsOptional()
  workerId?: string | null;

  @ApiPropertyOptional({
    description: 'The `updatedAt` the change was made on: changed since by someone else, 409 rather than overwritten',
  })
  @IsISO8601({ strict: true })
  @IsOptional()
  expectedUpdatedAt?: string;
}
