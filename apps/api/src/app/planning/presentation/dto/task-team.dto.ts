import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, Matches, Min } from 'class-validator';
import { PlainText } from '@shared/validation/plain-text';
import {
  IAssignTaskWorker,
  IAttachWorksiteWorker,
  IChangeRate,
  ILinkTaskEquipment,
  PayMode,
} from '@chantia/shared';
import { IsMoney } from '@shared/validation/is-money.decorator';
import { IsUuid } from '@shared/validation/uuid';

export class AssignTaskWorkerDto implements IAssignTaskWorker {
  @ApiProperty({ format: 'uuid' })
  @IsUuid()
  workerId: string;

  @ApiProperty({ enum: PayMode })
  @IsEnum(PayMode)
  payMode: PayMode;

  @ApiPropertyOptional({
    description:
      'In the currency’s smallest unit. Required by the task; by the hour or the day, ' +
      'the worker’s rate by default.',
  })
  @IsMoney()
  @Min(0)
  @IsOptional()
  rate?: number;
}

export class LinkTaskEquipmentDto implements ILinkTaskEquipment {
  @ApiProperty({ format: 'uuid', description: 'A booking of a machine on the worksite' })
  @IsUuid()
  equipmentAssignmentId: string;
}

export class AttachWorksiteWorkerDto implements IAttachWorksiteWorker {
  @ApiProperty({ format: 'uuid' })
  @IsUuid()
  workerId: string;

  @ApiProperty({ enum: [PayMode.DAY, PayMode.HOUR], description: 'A lump sum needs a task.' })
  @IsEnum(PayMode)
  payMode: PayMode;

  @ApiPropertyOptional({ description: 'In the currency’s smallest unit; the worker’s rate by default.' })
  @IsMoney()
  @Min(0)
  @IsOptional()
  rate?: number;
}

export class ChangeRateDto implements IChangeRate {
  @ApiProperty({ description: 'In the currency’s smallest unit.' })
  @IsMoney()
  @Min(0)
  rate: number;

  @ApiPropertyOptional({ enum: PayMode, description: 'Changes the way of paying too.' })
  @IsEnum(PayMode)
  @IsOptional()
  payMode?: PayMode;

  @ApiPropertyOptional({
    example: '2026-12-16',
    description: 'The first day paid at this rate: today or later, today by default.',
  })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'effectiveFrom must be a day, YYYY-MM-DD' })
  @IsOptional()
  effectiveFrom?: string;

  @ApiPropertyOptional({ example: 'Ancienneté', description: 'Kept in the history, shown on the worker’s file.' })
  @PlainText({ max: 200, multiline: true })
  @IsOptional()
  reason?: string;
}
