import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IRateChange } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  WORKER_REPOSITORY_PORT,
  WorkerRepositoryPort,
} from '../../domain/ports/worker-repository.port';
import { GetWorkerRateHistoryQuery } from './get-worker-rate-history.query';

/** The history of a worker's raises, across their file, worksites and tasks. */
@QueryHandler(GetWorkerRateHistoryQuery)
export class GetWorkerRateHistoryHandler implements IQueryHandler<GetWorkerRateHistoryQuery> {
  constructor(
    @Inject(WORKER_REPOSITORY_PORT)
    private readonly repository: WorkerRepositoryPort,
  ) {}

  async execute({ workerId }: GetWorkerRateHistoryQuery): Promise<IRateChange[]> {
    if (!(await this.repository.findById(workerId))) {
      throw new ResourceNotFoundException('Worker', workerId);
    }
    return this.repository.listRateHistory(workerId);
  }
}
