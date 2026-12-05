import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { ExternalRole, IAccountChoice, ISwitchAccount, UserRole } from '@chantia/shared';
import { IsUuid } from '@shared/validation/uuid';

export class SwitchAccountDto implements ISwitchAccount {
  @ApiProperty({ format: 'uuid', description: 'One of your accounts, as GET /auth/accounts lists them' })
  @IsUuid()
  accountId: string;

  @ApiProperty({ description: 'This session’s refresh token: revoked as the new session is made' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  refreshToken: string;
}

export class AccountChoiceDto implements IAccountChoice {
  @ApiProperty({ format: 'uuid' }) accountId: string;
  @ApiProperty({ format: 'uuid' }) organizationId: string;
  @ApiProperty() organizationName: string;
  @ApiProperty({ enum: UserRole }) role: UserRole;
  @ApiProperty({ enum: ExternalRole, nullable: true }) externalRole: ExternalRole | null;
  @ApiProperty({ description: 'The account this session is on' }) current: boolean;
}
