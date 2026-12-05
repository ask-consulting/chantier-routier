import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  ValidateNested,
} from 'class-validator';
import { ISaveAccessProfile, ISetUserAccesses, IUserAccess, Permission } from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

export class SaveAccessProfileDto implements ISaveAccessProfile {
  /** Read by every account manager, and shown on each account: nothing hidden in it. */
  @ApiProperty({ example: 'Secrétaire' })
  @PlainText({ max: 60, required: true })
  name: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @PlainText({ max: 240, multiline: true })
  description?: string | null;

  @ApiProperty({ enum: Permission, isArray: true })
  @IsArray()
  @IsEnum(Permission, { each: true })
  permissions: Permission[];
}

export class UserAccessDto implements IUserAccess {
  @ApiProperty({ format: 'uuid' })
  @IsUuid()
  profileId: string;

  @ApiProperty({ description: 'Every worksite, present and future' })
  @IsBoolean()
  allWorksites: boolean;

  @ApiProperty({ type: [String], format: 'uuid', description: 'Ignored when on every worksite' })
  @IsArray()
  @ArrayMaxSize(500)
  @IsUuid({ each: true })
  worksiteIds: string[];
}

export class SetUserAccessesDto implements ISetUserAccesses {
  @ApiProperty({ type: [UserAccessDto] })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => UserAccessDto)
  accesses: UserAccessDto[];
}
