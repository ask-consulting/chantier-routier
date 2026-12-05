import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { StaleEditException } from '@shared/domain/exceptions/stale-edit.exception';
import { Worksite } from '../../domain/entities/worksite.entity';
import {
  InvalidWorksiteScheduleException,
  UnknownWorksiteClientException,
} from '../../domain/exceptions/worksite.exceptions';
import {
  WORKSITE_REPOSITORY_PORT,
  WorksiteRepositoryPort,
} from '../../domain/ports/worksite-repository.port';
import { UpdateWorksiteCommand } from './update-worksite.command';

/**
 * Renames, reschedules, re-budgets or moves a worksite through its statuses —
 * one command, because they all end in the same row.
 *
 * The schedule is checked on the *merged* result, not on the payload: moving
 * only the end date before an unchanged start is exactly the mistake a partial
 * update makes easy.
 */
@CommandHandler(UpdateWorksiteCommand)
export class UpdateWorksiteHandler implements ICommandHandler<UpdateWorksiteCommand> {
  constructor(
    @Inject(WORKSITE_REPOSITORY_PORT)
    private readonly repository: WorksiteRepositoryPort,
  ) {}

  async execute(command: UpdateWorksiteCommand): Promise<Worksite> {
    const { worksiteId } = command;
    // Not a field of the worksite: what the change was made on.
    const { expectedUpdatedAt, ...data } = command.data;

    const worksite = await this.repository.findById(worksiteId);
    if (!worksite) {
      // Another tenant's row is not found either — the filter saw to that.
      throw new ResourceNotFoundException('Worksite', worksiteId);
    }
    // Changed by someone else since it was read for this change: refused
    // before anything else. The write is guarded too (the repository).
    if (expectedUpdatedAt !== undefined && worksite.updatedAt?.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw new StaleEditException('worksite');
    }

    const changed = worksite.with({
      ...data,
      plannedStartDate: toDate(data.plannedStartDate),
      plannedEndDate: toDate(data.plannedEndDate),
    });
    if (!changed.hasConsistentSchedule()) {
      throw new InvalidWorksiteScheduleException();
    }
    // Only a *change* of client is checked — a form resends the current one
    // on every save, and that one was checked when it was set.
    if (
      data.clientId &&
      data.clientId !== worksite.clientId &&
      !(await this.repository.isAssignableClient(data.clientId))
    ) {
      throw new UnknownWorksiteClientException(data.clientId);
    }

    return this.repository.save(changed);
  }
}

/** Keeps the `undefined` / `null` distinction `Worksite.with` relies on. */
function toDate(value: string | null | undefined): Date | null | undefined {
  if (value === undefined || value === null) {
    return value;
  }
  return new Date(value);
}
