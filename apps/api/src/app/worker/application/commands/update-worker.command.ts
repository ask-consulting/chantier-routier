import { IUpdateWorker } from '@chantia/shared';

export class UpdateWorkerCommand {
  constructor(
    public readonly workerId: string,
    public readonly data: IUpdateWorker,
    /** The account making the change: written in the rate history on a raise. */
    public readonly changedById: string | null = null,
  ) {}
}
