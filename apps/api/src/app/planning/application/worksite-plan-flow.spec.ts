import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IWorksiteTask, PlanNodeLevel } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  AfterNotSiblingException,
  InvalidLineChangeException,
  InvalidPlanSourceException,
  InvalidTaskDatesException,
  PlanOfCompletedWorksiteException,
  TaskHasRecordsException,
  TaskInUseException,
  TaskTooDeepException,
  PlanHasContractItemsException,
  PlanHasExpensesException,
  TaskDatesFromChildrenException,
  WorksitePeriodRequiredException,
  WorksitePlanExistsException,
} from '../domain/exceptions/worksite-plan.exceptions';
import { NewTask, SourceNode } from '../domain/plan-tree';
import {
  AddWorksiteTaskHandler,
  DeleteWorksitePlanHandler,
  DeleteWorksiteTaskHandler,
  GetWorksitePlanHandler,
  InitializeWorksitePlanHandler,
  UpdateWorksiteTaskHandler,
} from './worksite-plan.handlers';
import {
  AddWorksiteTaskCommand,
  DeleteWorksitePlanCommand,
  DeleteWorksiteTaskCommand,
  GetWorksitePlanQuery,
  InitializeWorksitePlanCommand,
  UpdateWorksiteTaskCommand,
} from './worksite-plan.messages';

const repository = {
  findPeriod: vi.fn(),
  findTree: vi.fn(),
  createIfEmpty: vi.fn(),
  deleteAll: vi.fn(),
  findTaskShape: vi.fn(),
  addLine: vi.fn(),
  updateTask: vi.fn(),
  deleteLine: vi.fn(),
  updateProgress: vi.fn(),
};
const sources = { findTemplate: vi.fn(), findOrganizationPlan: vi.fn() };
const node = (label: string, children: SourceNode[] = [], isControl = false): SourceNode => ({
  label,
  isControl,
  code: `code-${label}`,
  startPercent: null,
  durationPercent: null,
  children,
});
const task = (
  plannedStart: string | null,
  plannedEnd: string | null,
  children: IWorksiteTask[] = [],
): IWorksiteTask => ({
  id: 't',
  level: PlanNodeLevel.PHASE,
  label: 'x',
  isControl: false,
  plannedStart,
  plannedEnd,
  progress: 0,
  children,
});
const PERIOD = { start: '2026-01-01', end: '2026-01-10' };
const initialize = new InitializeWorksitePlanHandler(repository, sources);

beforeEach(() => {
  vi.resetAllMocks();
  repository.findTree.mockResolvedValue([]);
});

describe('starting a planning', () => {
  beforeEach(() => {
    repository.findPeriod.mockResolvedValue(PERIOD);
    repository.createIfEmpty.mockResolvedValue('created');
    sources.findTemplate.mockResolvedValue({
      nodes: [node('Fondations', [node('Fouilles'), node('Réception', [], true)])],
    });
  });

  const start = (data: object = { templateId: 'tpl' }) =>
    initialize.execute(new InitializeWorksitePlanCommand('org-1', 'ws-1', data));
  const written = (): NewTask[] => repository.createIfEmpty.mock.calls[0]?.[2] as NewTask[];

  it('copies the plan with its levels, order and control points', async () => {
    await start();

    expect(repository.createIfEmpty.mock.calls[0]?.slice(0, 2)).toEqual(['org-1', 'ws-1']);
    const [phase, first, second] = written();
    expect(phase).toMatchObject({ label: 'Fondations', level: 'phase', parentId: null });
    expect(first).toMatchObject({ level: 'task', parentId: phase?.id, sortOrder: 1 });
    expect(second).toMatchObject({ isControl: true, sortOrder: 2, sourceCode: 'code-Réception' });
  });

  it('proposes dates on the lowest lines only', async () => {
    await start();

    const [phase, first, second] = written();
    expect(phase?.plannedStart).toBeNull();
    expect(first).toMatchObject({ plannedStart: '2026-01-01', plannedEnd: '2026-01-05' });
    expect(second).toMatchObject({ plannedStart: '2026-01-06', plannedEnd: '2026-01-10' });
  });

  it('asks for French labels unless told otherwise', async () => {
    await start();
    await start({ templateId: 'tpl', locale: 'aeb-Latn' });

    expect(sources.findTemplate.mock.calls.map((call) => call[1])).toEqual(['fr', 'aeb-Latn']);
  });

  it('can start from one of the organization’s plans', async () => {
    sources.findOrganizationPlan.mockResolvedValue({ nodes: [node('Ma phase')] });

    await start({ organizationPlanId: 'plan-1' });

    expect(sources.findTemplate).not.toHaveBeenCalled();
    expect(written()[0]?.label).toBe('Ma phase');
  });

  it('wants exactly one source', async () => {
    await expect(start({})).rejects.toBeInstanceOf(InvalidPlanSourceException);
    await expect(start({ templateId: 'a', organizationPlanId: 'b' })).rejects.toBeInstanceOf(
      InvalidPlanSourceException,
    );
  });

  it('answers 404 for a worksite the caller cannot see, or an unknown plan', async () => {
    sources.findTemplate.mockResolvedValue(null);
    await expect(start()).rejects.toBeInstanceOf(ResourceNotFoundException);

    repository.findPeriod.mockResolvedValue(null);
    await expect(start()).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(repository.createIfEmpty).not.toHaveBeenCalled();
  });

  it('needs the worksite’s period to propose dates', async () => {
    repository.findPeriod.mockResolvedValue({ start: '2026-01-01', end: null });

    await expect(start()).rejects.toBeInstanceOf(WorksitePeriodRequiredException);
  });

  it('refuses to overwrite a planning', async () => {
    repository.createIfEmpty.mockResolvedValue('exists');

    await expect(start()).rejects.toBeInstanceOf(WorksitePlanExistsException);
  });

  it('starts no planning on a completed worksite', async () => {
    repository.createIfEmpty.mockResolvedValue('completed');

    await expect(start()).rejects.toBeInstanceOf(PlanOfCompletedWorksiteException);
  });
});

describe('reading a planning', () => {
  const read = new GetWorksitePlanHandler(repository);

  it('gives a phase the dates of its lines', async () => {
    repository.findPeriod.mockResolvedValue(PERIOD);
    repository.findTree.mockResolvedValue([
      task(null, null, [task('2026-01-02', '2026-01-03'), task('2026-01-05', '2026-01-09')]),
    ]);

    const plan = await read.execute(new GetWorksitePlanQuery('ws-1'));

    expect(plan.tasks[0]).toMatchObject({ plannedStart: '2026-01-02', plannedEnd: '2026-01-09' });
  });

  it('answers 404 for a worksite the caller cannot see', async () => {
    repository.findPeriod.mockResolvedValue(null);

    await expect(read.execute(new GetWorksitePlanQuery('x'))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });
});

describe('deleting a planning', () => {
  const remove = new DeleteWorksitePlanHandler(repository);

  it('keeps a planning whose tasks carry contract items', async () => {
    repository.findPeriod.mockResolvedValueOnce(PERIOD);
    repository.deleteAll.mockResolvedValueOnce('contractItems');

    await expect(remove.execute(new DeleteWorksitePlanCommand('ws-1'))).rejects.toBeInstanceOf(
      PlanHasContractItemsException,
    );
  });

  it('keeps a planning whose tasks carry expenses, and says so', async () => {
    repository.findPeriod.mockResolvedValueOnce(PERIOD);
    repository.deleteAll.mockResolvedValueOnce('expenses');

    await expect(remove.execute(new DeleteWorksitePlanCommand('ws-1'))).rejects.toBeInstanceOf(PlanHasExpensesException);
  });

  it('deletes only what the caller can see', async () => {
    repository.findPeriod.mockResolvedValueOnce(PERIOD).mockResolvedValueOnce(null);
    repository.deleteAll.mockResolvedValueOnce('deleted');

    await remove.execute(new DeleteWorksitePlanCommand('ws-1'));
    await expect(remove.execute(new DeleteWorksitePlanCommand('x'))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );

    expect(repository.deleteAll.mock.calls).toEqual([['ws-1']]);
  });

  it('keeps the planning of a completed worksite, and answers 404 for one gone meanwhile', async () => {
    repository.findPeriod.mockResolvedValue(PERIOD);
    repository.deleteAll.mockResolvedValueOnce('completed').mockResolvedValueOnce('unknown');
    await expect(remove.execute(new DeleteWorksitePlanCommand('ws-1'))).rejects.toBeInstanceOf(PlanOfCompletedWorksiteException);
    await expect(remove.execute(new DeleteWorksitePlanCommand('ws-1'))).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});

describe('moving a line', () => {
  const update = new UpdateWorksiteTaskHandler(repository);
  const move = (plannedStart: string, plannedEnd: string) =>
    update.execute(new UpdateWorksiteTaskCommand('t-1', { plannedStart, plannedEnd }));

  it('moves a lowest line, even past the end of the worksite', async () => {
    repository.updateTask.mockResolvedValue('done');

    await move('2026-01-03', '2030-01-05');

    expect(repository.updateTask).toHaveBeenCalledWith('t-1', { plannedStart: '2026-01-03', plannedEnd: '2030-01-05' });
  });

  it('refuses an end before the start', async () => {
    await expect(move('2026-01-05', '2026-01-03')).rejects.toBeInstanceOf(
      InvalidTaskDatesException,
    );
  });

  it('refuses a line that takes its dates from others', async () => {
    repository.updateTask.mockResolvedValue('hasChildren');

    await expect(move('2026-01-01', '2026-01-02')).rejects.toBeInstanceOf(
      TaskDatesFromChildrenException,
    );
  });

  it('answers 404 for a line the caller cannot see', async () => {
    repository.updateTask.mockResolvedValue('unknown');

    await expect(move('2026-01-01', '2026-01-02')).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });
});

describe('adding a line, and changing one', () => {
  const add = new AddWorksiteTaskHandler(repository);
  const adding = (data: Record<string, string>) => add.execute(new AddWorksiteTaskCommand('o', 'ws', { label: 'Décapage', ...data }));
  const change = new UpdateWorksiteTaskHandler(repository);
  const changing = (data: Record<string, string>) => change.execute(new UpdateWorksiteTaskCommand('t-1', data));

  it('passes what is left out as null, and gives back the line added', async () => {
    const task = { id: 'n', label: 'Décapage' };
    repository.addLine.mockResolvedValueOnce({ kind: 'added', task });
    await expect(adding({})).resolves.toBe(task);
    expect(repository.addLine).toHaveBeenCalledWith('o', 'ws', { parentId: null, label: 'Décapage', afterId: null, plannedStart: null, plannedEnd: null });
  });

  it('turns each refusal into its exception, the unknown one named', async () => {
    const cases: [object, unknown][] = [
      [{ kind: 'unknown', id: 'ws' }, ResourceNotFoundException],
      [{ kind: 'unknown', id: 'p' }, ResourceNotFoundException],
      [{ kind: 'completed' }, PlanOfCompletedWorksiteException],
      [{ kind: 'tooDeep' }, TaskTooDeepException],
      [{ kind: 'afterNotSibling' }, AfterNotSiblingException],
      [{ kind: 'inUse' }, TaskInUseException],
    ];
    for (const [outcome, exception] of cases) {
      repository.addLine.mockResolvedValueOnce(outcome);
      await expect(adding({ parentId: 'p' })).rejects.toBeInstanceOf(exception);
    }
    repository.addLine.mockResolvedValueOnce({ kind: 'unknown', id: 'ws' });
    await expect(adding({})).rejects.toMatchObject({ message: expect.stringContaining('Worksite') });
  });

  it('wants dates together, the start first — on an add as on a change — and something to change', async () => {
    for (const run of [adding, changing]) {
      await expect(run({ plannedStart: '2026-01-01' })).rejects.toBeInstanceOf(InvalidLineChangeException);
      await expect(run({ plannedEnd: '2026-01-01' })).rejects.toBeInstanceOf(InvalidLineChangeException);
      await expect(run({ plannedStart: '2026-01-05', plannedEnd: '2026-01-03' })).rejects.toBeInstanceOf(InvalidTaskDatesException);
    }
    await expect(changing({})).rejects.toBeInstanceOf(InvalidLineChangeException);
    expect(repository.addLine).not.toHaveBeenCalled();
    expect(repository.updateTask).not.toHaveBeenCalled();
  });

  it('renames a line; a completed worksite refuses', async () => {
    repository.updateTask.mockResolvedValueOnce('done');
    await expect(changing({ label: 'Déblai' })).resolves.toBeUndefined();
    repository.updateTask.mockResolvedValueOnce('completed');
    await expect(changing({ label: 'Déblai' })).rejects.toBeInstanceOf(PlanOfCompletedWorksiteException);
  });
});

describe('deleting a line', () => {
  const remove = new DeleteWorksiteTaskHandler(repository);
  const deleting = () => remove.execute(new DeleteWorksiteTaskCommand('t-1', 'u-1'));

  it('deletes, leaving a trace of who and what — or says why not', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    repository.deleteLine.mockResolvedValueOnce({ kind: 'deleted', worksiteId: 'ws', linesBelow: 2 });
    await expect(deleting()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith({ event: 'worksiteTask.deleted', taskId: 't-1', worksiteId: 'ws', linesBelow: 2, by: 'u-1' });
    log.mockRestore();
    const cases: [string, unknown][] = [
      ['unknown', ResourceNotFoundException],
      ['completed', PlanOfCompletedWorksiteException],
      ['records', TaskHasRecordsException],
    ];
    for (const [outcome, exception] of cases) {
      repository.deleteLine.mockResolvedValueOnce({ kind: outcome });
      await expect(deleting()).rejects.toBeInstanceOf(exception);
    }
  });
});
