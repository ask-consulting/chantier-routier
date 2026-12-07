import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

/**
 * Every row that points at a line of the plan, by key, and what deleting the
 * line does with it (docs/22): counted as a fact — the delete refused — or
 * gone with the line. A relation added without its place here fails: it must
 * be counted in `deleteLine`, or said to go with the line.
 *
 * `timesheet_corrections` names lines with no key, so no relation shows it
 * here: it is counted all the same.
 */
const COUNTED = ['ControlCheck.task', 'Expense.task', 'JournalEntry.task', 'PayrollMonthLumpSum.task', 'Timesheet.task', 'WorkerRateChange.task'];
/** Taken off first (its quantities, counted, hold it) or by the cascade: what only describes the line. */
const GO_WITH = ['TaskBudget.task', 'TaskContractItem.task', 'TaskEquipment.task', 'TaskMaterial.task', 'TaskWorker.task', 'WorksiteTask.parent'];

describe('what points at a line of the plan', () => {
  it('is known to the delete, each relation: counted or gone with it', () => {
    const relations = Prisma.dmmf.datamodel.models.flatMap((model) =>
      model.fields.filter((field) => field.type === 'WorksiteTask' && (field.relationFromFields?.length ?? 0) > 0).map((field) => `${model.name}.${field.name}`),
    );
    expect(relations.sort()).toEqual([...COUNTED, ...GO_WITH].sort());
  });
});
