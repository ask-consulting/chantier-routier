import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ExternalRole, ICreateUser, IUserAccess, Locale, UserRole } from '@chantia/shared';
import { IsUuid } from '@shared/validation/uuid';

/** A profile on every worksite, or on these. */
export class InvitedAccessDto implements IUserAccess {
  @ApiProperty({ format: 'uuid' })
  @IsUuid()
  profileId: string;

  @ApiProperty()
  @IsBoolean()
  allWorksites: boolean;

  @ApiProperty({ type: [String], format: 'uuid' })
  @IsArray()
  @ArrayMaxSize(500)
  @IsUuid({ each: true })
  worksiteIds: string[];
}

/**
 * No password field, on purpose.
 *
 * The invitee sets their own through the link, so an admin never chooses — nor
 * learns — their team's passwords.
 */
export class InviteUserDto implements ICreateUser {
  @ApiProperty({ example: 'chef.chantier@ellouze-construction.fr' })
  @IsEmail()
  @MaxLength(255)
  email: string;

  @ApiProperty({ example: 'Karim' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  firstName: string;

  @ApiProperty({ example: 'Benali' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  lastName: string;

  @ApiPropertyOptional({ enum: UserRole, default: UserRole.WORKER })
  @IsEnum(UserRole)
  @IsOptional()
  role?: UserRole;

  @ApiPropertyOptional({ enum: Locale, default: Locale.FRENCH, description: 'Interface language' })
  @IsEnum(Locale)
  @IsOptional()
  locale?: Locale;

  @ApiPropertyOptional({
    type: [InvitedAccessDto],
    description: 'What the person may do, and where — in place of the base profile of `role`',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => InvitedAccessDto)
  accesses?: InvitedAccessDto[];

  @ApiPropertyOptional({
    enum: ExternalRole,
    description:
      'An outside party (client, engineer, inspector, laboratory): `accesses` is then required, on named ' +
      'worksites, within the outside profiles; `role` and `workerId` are ignored',
  })
  @IsEnum(ExternalRole)
  @IsOptional()
  externalRole?: ExternalRole;

  @ApiPropertyOptional({ nullable: true, description: 'Links the account to an existing worker record' })
  @IsUuid()
  @IsOptional()
  workerId?: string | null;
}
