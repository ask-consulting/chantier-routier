import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { IValidateDaoImport } from '@chantia/shared';
import { PlainText } from '@shared/validation/plain-text';
import { IsUuid } from '@shared/validation/uuid';

/** The worksite's name and code under the rules of `POST /worksites`: one worksite, however it is made. */
export class ValidateDaoImportDto implements IValidateDaoImport {
  @ApiProperty({ description: 'Drawn by the screen once per validation: sent again after a cut, the same worksite' })
  @IsUuid()
  requestId: string;

  @ApiProperty({ description: 'The `version` of the draft read' })
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  version: number;

  @ApiProperty({ example: 'Réfection RN7 - section nord' })
  @PlainText({ max: 200 })
  worksiteName: string;

  @ApiProperty({ example: 'AO-12-2026' })
  @PlainText({ max: 50 })
  worksiteCode: string;

  @ApiPropertyOptional({ nullable: true, description: 'A client of the same organization' })
  @IsUuid()
  @IsOptional()
  clientId?: string | null;
}
