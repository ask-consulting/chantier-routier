import { ICreateWorker } from '@chantia/shared';

export class CreateWorkerCommand {
  constructor(
    public readonly organizationId: string,
    public readonly data: ICreateWorker,
    /** The account adding the worker: written in their rate history. */
    public readonly changedById: string | null = null,
  ) {}
}
