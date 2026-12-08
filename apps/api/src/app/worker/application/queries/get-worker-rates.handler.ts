import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { IWorkerRate } from '@chantia/shared';
import { WORKER_REPOSITORY_PORT, WorkerRepositoryPort } from '../../domain/ports/worker-repository.port';
import { GetWorkerRatesQuery } from './get-worker-rates.query';

/** The rate of every worker of the company not deleted, active or not, by name. */
@QueryHandler(GetWorkerRatesQuery)
export class GetWorkerRatesHandler implements IQueryHandler<GetWorkerRatesQuery> {
  constructor(@Inject(WORKER_REPOSITORY_PORT) private readonly repository: WorkerRepositoryPort) {}

  execute(): Promise<IWorkerRate[]> {
    return this.repository.listRates();
  }
}
