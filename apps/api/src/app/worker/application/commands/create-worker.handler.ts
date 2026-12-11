import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { randomUUID } from 'node:crypto';
import { siteToday, workerPayProblem } from '@chantia/shared';
import { WorkerPayException } from '../../domain/exceptions/worker-pay.exception';
import { Worker } from '../../domain/entities/worker.entity';
import {
  WORKER_REPOSITORY_PORT,
  WorkerRepositoryPort,
} from '../../domain/ports/worker-repository.port';
import { CreateWorkerCommand } from './create-worker.command';

/**
 * Adds somebody to the payroll — with no account, and no way to make one here.
 *
 * Giving them access is a separate act, on a separate screen: `POST /users`
 * with this worker's id. That order matters, because most people on a worksite
 * will never get past this step.
 */
@CommandHandler(CreateWorkerCommand)
export class CreateWorkerHandler implements ICommandHandler<CreateWorkerCommand> {
  constructor(
    @Inject(WORKER_REPOSITORY_PORT)
    private readonly repository: WorkerRepositoryPort,
  ) {}

  async execute(command: CreateWorkerCommand): Promise<Worker> {
    const { organizationId, data, changedById } = command;
    const today = siteToday(new Date());
    const problem = workerPayProblem(data, null, today);
    if (problem) {
      throw new WorkerPayException(problem);
    }

    // The first line of their rate history: the pay they start on, if any.
    const worker = Worker.create({
        id: randomUUID(),
        organizationId,
        name: data.name,
        qualification: data.qualification,
        hourlyRate: data.hourlyRate,
        pay: data.pay ? { payBasis: data.pay.payBasis, rate: data.pay.rate } : null,
        active: data.active,
      });
    return this.repository.save(worker, worker.pay ? { pay: worker.pay, previousRate: null, changedById, effectiveFrom: today } : undefined);
  }
}
