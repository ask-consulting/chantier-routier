import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ISaveAccessProfile, ISetUserAccesses, IUserAccess, Permission } from '@chantia/shared';
import { IsUuid } from '@shared/validation/uuid';

export class SaveAccessProfileDto implements ISaveAccessProfile {
  @ApiProperty({ example: 'Secrétaire' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(240)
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
