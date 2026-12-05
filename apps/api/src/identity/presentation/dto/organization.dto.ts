import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PlainText } from '@shared/validation/plain-text';
import { IsBoolean, IsEmail, IsOptional, MaxLength, ValidateIf } from 'class-validator';
import { ISetAssistant, IUpdateOrganization } from '@chantia/shared';

/** Absent: unchanged. `null` or empty: cleared. The currency is not here, on purpose. */
export class UpdateOrganizationDto implements IUpdateOrganization {
  @ApiPropertyOptional({ example: 'ELLOUZE construction' })
  @IsOptional()
  // Blanks are not a name: the entity trims, so « » would store nothing. Read
  // by every account of the company and by its outside parties: nothing hidden.
  @PlainText({ max: 120, required: true })
  name?: string;

  @ApiPropertyOptional({ nullable: true, example: 'Société ELLOUZE Construction SARL' })
  @IsOptional()
  @PlainText({ max: 160 })
  legalName?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Matricule fiscal. Stored without spaces, upper case (normalizeTaxId).',
    example: '1234567/A/M/000',
  })
  @IsOptional()
  @PlainText({ max: 32 })
  taxId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @PlainText({ max: 240 })
  address?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @PlainText({ max: 32 })
  phone?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((dto: UpdateOrganizationDto) => Boolean(dto.email))
  @IsEmail()
  @MaxLength(160)
  email?: string | null;
}

export class SetAssistantDto implements ISetAssistant {
  @ApiProperty()
  @IsBoolean()
  enabled: boolean;
}
