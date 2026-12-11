import { ApiProperty } from '@nestjs/swagger';
import { IWorker, PayBasis } from '@chantia/shared';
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
  @ApiProperty() active: boolean;
  @ApiProperty({ required: false }) createdAt?: string;
  @ApiProperty({ required: false }) updatedAt?: string;
  @ApiProperty({ required: false, enum: PayBasis, description: 'With `payroll:read` only' }) payBasis?: PayBasis;
  @ApiProperty({ required: false, nullable: true, type: Number, description: 'In millimes, with `payroll:read` only' }) rate?: number | null;

  /**
   * The pay (docs/21) only with `payroll:read` on the whole company: left
   * out otherwise — never `null`, which would say « to be set ». The old
   * `hourlyRate` is never sent here: `GET /payroll/rates` keeps it.
   */
  static fromDomain(worker: Worker, withPay = false): WorkerResponseDto {
    const dto = new WorkerResponseDto();
    dto.id = worker.id;
    dto.organizationId = worker.organizationId;
    dto.name = worker.name;
    dto.qualification = worker.qualification;
    dto.active = worker.active;
    dto.createdAt = worker.createdAt?.toISOString();
    dto.updatedAt = worker.updatedAt?.toISOString();
    if (withPay) {
      dto.rate = worker.pay?.rate ?? null;
      if (worker.pay) {
        dto.payBasis = worker.pay.payBasis;
      }
    }
    return dto;
  }
}
