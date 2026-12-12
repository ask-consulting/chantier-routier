import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { USES } from './worksite-plan.repository';

/**
 * Every row that points at a line of the plan, by key, and what deleting the
 * line does with it (docs/22): counted as a fact — the delete refused — or
 * gone with the line. A relation added without its place here fails: it must
 * be counted in `deleteLine`, or said to go with the line.
 *
 * It sees relations only: a column naming a line without a key would pass it
 * by. There is none — `timesheet_corrections` has its keys since the
 * migration `composite_keys` — and none is to be added.
 */
const COUNTED = [
  'ControlCheck.task',
  'Expense.task',
  'HseEvent.task',
  'SubcontractTask.task',
  'JournalEntry.task',
  'MaterialConsumption.task',
  'PayrollMonthLumpSum.task',
  'Timesheet.task',
  'TimesheetCorrection.previousTask',
  'TimesheetCorrection.task',
  'WorkerRateChange.task',
];
/** Taken off first (its quantities, counted, hold it) or by the cascade: what only describes the line. */
const GO_WITH = ['TaskBudget.task', 'TaskCompletion.task', 'TaskContractItem.task', 'TaskEquipment.task', 'TaskMaterial.task', 'TaskWorker.task', 'WorksiteTask.parent'];

/** Read otherwise by `addLine`, or no use of the line: its lines below, its budget, its progress; a day's history, which says what was. */
const NOT_USES = ['children', 'budget', 'completions', 'corrections', 'previousCorrections'];

describe('what points at a line of the plan', () => {
  it('is known to the delete, each relation: counted or gone with it', () => {
    const relations = Prisma.dmmf.datamodel.models.flatMap((model) =>
      model.fields.filter((field) => field.type === 'WorksiteTask' && (field.relationFromFields?.length ?? 0) > 0).map((field) => `${model.name}.${field.name}`),
    );
    expect(relations.sort()).toEqual([...COUNTED, ...GO_WITH].sort());
  });

  it('is known to a line added under it, each relation: a use that refuses it, or said not to be one', () => {
    const line = Prisma.dmmf.datamodel.models.find((model) => model.name === 'WorksiteTask')!;
    const pointing = line.fields.filter((field) => field.kind === 'object' && (field.relationFromFields?.length ?? 0) === 0).map((field) => field.name);
    expect(pointing.sort()).toEqual([...Object.keys(USES), ...NOT_USES].sort());
  });
});
