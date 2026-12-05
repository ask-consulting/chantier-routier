import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { IAcceptInvitation, IAcceptInvitationWithExistingAccount } from '@chantia/shared';

export class AcceptInvitationDto implements IAcceptInvitation {
  @ApiProperty({ description: 'The opaque token from the invitation link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  token: string;

  /** Sent to the invited address on request (POST /auth/invitation/:token/code). */
  @ApiProperty({ description: 'The 6-digit code sent to the invited address', example: '042517' })
  @Matches(/^\d{6}$/)
  code: string;

  /** Policy enforced by the handler — see docs/08-identity-module.md §7. */
  @ApiProperty({ format: 'password', minLength: 10 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  password: string;

  /** The name as the person confirms or corrects it (#132): the invitation's when left out. */
  @ApiPropertyOptional({ example: 'Karim', maxLength: 100 })
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Benali', maxLength: 100 })
  @IsOptional()
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  lastName?: string;
}

/** Accepting with the password the person already has (PR 2b). */
export class AcceptInvitationWithExistingAccountDto implements IAcceptInvitationWithExistingAccount {
  @ApiProperty({ description: 'The opaque token from the invitation link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  token: string;

  /** Sent to the invited address on request (POST /auth/invitation/:token/code). */
  @ApiProperty({ description: 'The 6-digit code sent to the invited address', example: '042517' })
  @Matches(/^\d{6}$/)
  code: string;

  /** The invitation's address, sent back: attempts are counted against it, as a sign-in's are. */
  @ApiProperty({ format: 'email' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(254)
  email: string;

  @ApiProperty({ format: 'password' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  password: string;
}
