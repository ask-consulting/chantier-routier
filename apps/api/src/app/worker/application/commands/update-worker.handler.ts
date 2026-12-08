import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { Worker } from '../../domain/entities/worker.entity';
import {
  WORKER_REPOSITORY_PORT,
  WorkerRepositoryPort,
} from '../../domain/ports/worker-repository.port';
import { UpdateWorkerCommand } from './update-worker.command';

/**
 * Renames, re-rates, or deactivates — one command, because they are one act
 * from the caller's side and they all end in the same row.
 *
 * **Changing an hourly rate does not rewrite history.** Each day of the roll
 * call freezes the rate in force on it when it is recorded (`timesheets.rate`),
 * and the labour cost reads that — never the worker's rate of today. A raise
 * is written in the worker's rate history, from today: the days after it are
 * paid at the new rate, the days before keep theirs.
 *
 * (This comment used to say the opposite was safe because « the rate is read
 * at computation time ». It was not: every past hour was revalued at the
 * latest rate. The snapshot is the fix.)
 */
@CommandHandler(UpdateWorkerCommand)
export class UpdateWorkerHandler implements ICommandHandler<UpdateWorkerCommand> {
  constructor(
    @Inject(WORKER_REPOSITORY_PORT)
    private readonly repository: WorkerRepositoryPort,
  ) {}

  async execute(command: UpdateWorkerCommand): Promise<Worker> {
    const { workerId, changedById } = command;
    // Not a field of the worker: what the change was made on.
    const { expectedUpdatedAt, ...data } = command.data;

    const worker = await this.repository.findById(workerId);
    if (!worker) {
      // Another tenant's row is not found either — the filter saw to that.
      throw new ResourceNotFoundException('Worker', workerId);
    }
    // Changed by someone else since it was read for this change: refused
    // before anything else. The write is guarded too (the repository).
    if (expectedUpdatedAt !== undefined && worker.updatedAt?.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw new StaleEditException('worker');
    }

    const raised = data.hourlyRate !== undefined && data.hourlyRate !== worker.hourlyRate;
    return this.repository.save(
      worker.with(data),
      raised ? { previousRate: worker.hourlyRate, changedById } : undefined,
    );
  }
}
