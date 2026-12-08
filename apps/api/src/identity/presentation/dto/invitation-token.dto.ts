import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/**
 * An invitation's link, sent in the body (#145): an address is written to
 * the access logs of every intermediary (proxy, host), a body is not.
 */
export class InvitationTokenDto {
  @ApiProperty({ description: 'The opaque token from the invitation link' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(512)
  token: string;
}
