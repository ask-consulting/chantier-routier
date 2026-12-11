import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { siteToday, workerPayProblem } from '@chantia/shared';
import { MonthlyWorkerModeException } from '@shared/domain/exceptions/monthly-worker-mode.exception';
import { WorkerPayException } from '../../domain/exceptions/worker-pay.exception';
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

    // The pay (docs/21): checked as the screen checks it, against the file's
    // basis — a change needs its reason, the first pay set does not.
    const today = siteToday(new Date());
    const problem = workerPayProblem(data, worker.pay ? { payBasis: worker.pay.payBasis } : null, today);
    if (problem) {
      throw new WorkerPayException(problem);
    }
    const { pay: sent, ...rest } = data;
    const effectiveFrom = sent?.effectiveFrom ?? today;
    // The file holds the pay in force: one dated later goes to the history
    // only, and the file reads it there on its day (docs/21).
    const later = effectiveFrom > today;
    const given = worker.with({ ...rest, pay: sent ? { payBasis: sent.payBasis, rate: sent.rate } : undefined });
    const next = later ? worker.with(rest) : given;
    const basis = given.pay?.payBasis ?? null;
    if (basis !== null && basis !== (worker.pay?.payBasis ?? null) && (await this.repository.assignedOtherwise(worker.id, basis))) {
      // A worker paid by the month is so everywhere: their assignments first.
      throw new MonthlyWorkerModeException('pay.payBasis');
    }
    const pay = given.pay;
    const changed = pay !== null && (pay.payBasis !== worker.pay?.payBasis || pay.rate !== worker.pay?.rate);
    return this.repository.save(
      next,
      changed ? { pay, previousRate: worker.pay?.rate ?? null, changedById, effectiveFrom, reason: sent?.reason?.trim() || null } : undefined,
    );
  }
}
