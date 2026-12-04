import { ApiProperty } from '@nestjs/swagger';
import { IWorker } from '@chantia/shared';
import { Worker } from '../../domain/entities/worker.entity';

/**
 * An HR record on the wire. No email, no role, nothing that could sign in —
 * a worker is not an account, and this DTO is where that stays true.
 */
export class WorkerResponseDto implements IWorker {
  @ApiProperty() id: string;
  @ApiProperty() organizationId: string;
  @ApiProperty() name: string;
  @ApiProperty({ nullable: true, type: String }) qualification: string | null;
  @ApiProperty({
    example: 18_500,
    required: false,
    nullable: true,
    type: Number,
    description: 'Absent without `budget:read` on every worksite; `null` while still to be set',
  })
  hourlyRate?: number | null;
  @ApiProperty() active: boolean;
  @ApiProperty({ required: false }) createdAt?: string;
  @ApiProperty({ required: false }) updatedAt?: string;

  /**
   * A rate is the company's money: shown only to whoever reads the budget on
   * every worksite — not on one, where the person may never have worked.
   */
  static fromDomain(worker: Worker, options: { includeMoney: boolean }): WorkerResponseDto {
    const dto = new WorkerResponseDto();
    dto.id = worker.id;
    dto.organizationId = worker.organizationId;
    dto.name = worker.name;
    dto.qualification = worker.qualification;
    if (options.includeMoney) {
      dto.hourlyRate = worker.hourlyRate;
    }
    dto.active = worker.active;
    dto.createdAt = worker.createdAt?.toISOString();
    dto.updatedAt = worker.updatedAt?.toISOString();
    return dto;
  }
}
