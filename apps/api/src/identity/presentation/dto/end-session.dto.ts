import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { IEndSessionRequest } from '@chantia/shared';

export class EndSessionDto implements IEndSessionRequest {
  @ApiProperty({ description: 'The refresh token of the session to end' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  refreshToken: string;
}
