import { beforeEach, describe, expect, it, vi } from 'vitest';
import { baseGrant, IWorksiteTask, PlanNodeLevel, UserRole } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { CommandBus } from '@nestjs/cqrs';
import { EnterTaskPercentageCommand } from '../../progress/application/completion.handlers';
import {
  InvalidWorksiteMembersException,
  ManualProgressRemovedException,
  PlanOfCompletedWorksiteException,
  TaskProgressFromChildrenException,
  ProgressByCheckException,
  ProgressChangedException,
  TaskProgressFromQuantitiesException,
  UnknownAccessProfileException,
} from '../domain/exceptions/worksite-plan.exceptions';
import { WorksiteWithPlan } from '../domain/ports/worksite-team.port';
import {
  GetMyWorksiteHandler,
  GetMyWorksitesHandler,
  GetWorksiteMembersHandler,
  SetWorksiteMembersHandler,
  UpdateTaskProgressHandler,
} from './worksite-team.handlers';
import {
  GetMyWorksiteQuery,
  GetMyWorksitesQuery,
  GetWorksiteMembersQuery,
  SetWorksiteMembersCommand,
  UpdateTaskProgressCommand,
} from './worksite-plan.messages';

const plans = {
  findPeriod: vi.fn(),
  findTree: vi.fn(),
  createIfEmpty: vi.fn(),
  deleteAll: vi.fn(),
  findTaskShape: vi.fn(),
  addLine: vi.fn(),
  updateTask: vi.fn(),
  deleteLine: vi.fn(),
};
const team = {
  listMembers: vi.fn(),
  findActiveUserIds: vi.fn(),
  findProfileIds: vi.fn(),
  findVisible: vi.fn(),
};
const ADMIN = { id: 'admin', grant: baseGrant(UserRole.ADMIN, 'all') };
const FOREMAN = { id: 'chef', grant: baseGrant(UserRole.FOREMAN, ['ws', 'a']) };
const access = { grantFor: vi.fn(), standingOf: vi.fn(), changed: vi.fn(), setWorksiteMembers: vi.fn() };

const leaf = (plannedEnd: string, progress: number): IWorksiteTask => ({
  id: plannedEnd,
  level: PlanNodeLevel.SUBTASK,
  label: plannedEnd,
  isControl: false,
  plannedStart: '2026-01-01',
  plannedEnd,
  progress,
  children: [],
});
const worksite = (id: string, tasks: IWorksiteTask[]): WorksiteWithPlan => ({
  id,
  code: id,
  name: id,
  client: null,
  plannedStartDate: '2026-01-01',
  plannedEndDate: '2026-03-01',
  tasks,
  memberCount: 2,
});

beforeEach(() => vi.resetAllMocks());

describe('« mes chantiers »', () => {
  const list = new GetMyWorksitesHandler(team);
  const one = new GetMyWorksiteHandler(team);

  it('asks for every worksite for an admin, and only those of their accesses for anybody else', async () => {
    team.findVisible.mockResolvedValue([]);

    await list.execute(new GetMyWorksitesQuery(ADMIN, '2026-01-10'));
    await list.execute(new GetMyWorksitesQuery(FOREMAN, '2026-01-10'));

    expect(team.findVisible.mock.calls).toEqual([
      [{ worksiteIds: 'all' }],
      [{ worksiteIds: ['ws', 'a'] }],
    ]);
  });

  it('summarizes each worksite from its planning, the late ones first', async () => {
    team.findVisible.mockResolvedValue([
      worksite('fine', [leaf('2026-02-01', 0)]),
      worksite('late', [leaf('2026-01-05', 50)]),
    ]);

    const result = await list.execute(new GetMyWorksitesQuery(FOREMAN, '2026-01-10'));

    expect(result.map((w) => [w.id, w.health, w.delayDays])).toEqual([
      ['late', 'late', 5],
      ['fine', 'ok', 0],
    ]);
    expect(result[0]).toMatchObject({ progress: 50, memberCount: 2 });
    expect(result[0]).not.toHaveProperty('tasks');
  });

  it('answers 404 for a worksite the caller may not see', async () => {
    team.findVisible.mockResolvedValueOnce([worksite('a', [])]).mockResolvedValueOnce([]);

    await expect(
      one.execute(new GetMyWorksiteQuery(FOREMAN, 'a', '2026-01-10')),
    ).resolves.toMatchObject({ id: 'a' });
    await expect(
      one.execute(new GetMyWorksiteQuery(FOREMAN, 'b', '2026-01-10')),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(team.findVisible.mock.calls[1]?.[0]).toEqual({ worksiteIds: ['ws', 'a'], id: 'b' });
  });
});

describe('entering progress', () => {
  // Written through the box (docs/27, provisional until step 4): the planning checks, the box writes and says how it went.
  const commandBus = { execute: vi.fn(async (_command: object): Promise<string> => 'written') };
  const update = new UpdateTaskProgressHandler(plans, team, commandBus as unknown as CommandBus);
  const enter = (caller = FOREMAN) =>
    update.execute(new UpdateTaskProgressCommand(caller, 't', 60));

  beforeEach(() => commandBus.execute.mockClear());

  it('records it through the box, by the caller, on a lowest line of one of the caller’s worksites', async () => {
    plans.findTaskShape.mockResolvedValue({ hasChildren: false, worksiteId: 'ws' });

    await enter();

    expect(commandBus.execute).toHaveBeenCalledWith(new EnterTaskPercentageCommand('t', FOREMAN.id, 60, undefined));
  });

  it('lets an admin enter it anywhere', async () => {
    plans.findTaskShape.mockResolvedValue({ hasChildren: false, worksiteId: 'elsewhere' });

    await enter(ADMIN);

    expect(commandBus.execute).toHaveBeenCalled();
  });

  it('answers 404 on a worksite the caller does not work on, or an unknown line', async () => {
    plans.findTaskShape.mockResolvedValueOnce({ hasChildren: false, worksiteId: 'elsewhere' });
    await expect(enter()).rejects.toBeInstanceOf(ResourceNotFoundException);

    plans.findTaskShape.mockResolvedValueOnce(null);
    await expect(enter()).rejects.toBeInstanceOf(ResourceNotFoundException);
    expect(commandBus.execute).not.toHaveBeenCalled();
  });

  it('refuses a line that takes its progress from others', async () => {
    plans.findTaskShape.mockResolvedValue({ hasChildren: true, worksiteId: 'ws' });

    await expect(enter()).rejects.toBeInstanceOf(TaskProgressFromChildrenException);
  });

  it('refuses a control line before writing: its progress is its checks’ — 400 controlByCheck', async () => {
    plans.findTaskShape.mockResolvedValue({ hasChildren: false, worksiteId: 'ws', isControl: true });

    await expect(enter()).rejects.toBeInstanceOf(ProgressByCheckException);
    expect(commandBus.execute).not.toHaveBeenCalled();
  });

  it('says what the box found under its lock, in the codes the apps already installed read', async () => {
    plans.findTaskShape.mockResolvedValue({ hasChildren: false, worksiteId: 'ws', isControl: false });
    const said = [
      ['unknown', ResourceNotFoundException],
      ['measured', TaskProgressFromQuantitiesException],
      ['changed', ProgressChangedException],
      ['manualRemoved', ManualProgressRemovedException],
      ['completed', PlanOfCompletedWorksiteException],
      ['children', TaskProgressFromChildrenException],
      ['control', ProgressByCheckException],
    ] as const;
    for (const [outcome, exception] of said) {
      commandBus.execute.mockResolvedValueOnce(outcome);
      await expect(update.execute(new UpdateTaskProgressCommand(FOREMAN, 't', 60, 40))).rejects.toBeInstanceOf(exception);
    }
    expect(commandBus.execute).toHaveBeenLastCalledWith(new EnterTaskPercentageCommand('t', FOREMAN.id, 60, 40));
  });
});

describe('who works on a worksite', () => {
  const read = new GetWorksiteMembersHandler(plans, team);
  const set = new SetWorksiteMembersHandler(plans, team, access);

  it('lists them, and answers 404 for an unknown worksite', async () => {
    plans.findPeriod.mockResolvedValueOnce({ start: null, end: null }).mockResolvedValueOnce(null);
    team.listMembers.mockResolvedValue([{ userId: 'u' }]);

    await expect(read.execute(new GetWorksiteMembersQuery('ws', false))).resolves.toEqual([
      { userId: 'u' },
    ]);
    await expect(read.execute(new GetWorksiteMembersQuery('x', false))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });

  it('shows an outside party the company’s people by name and profile name — no profile id, no other outside party', async () => {
    plans.findPeriod.mockResolvedValue({ start: null, end: null });
    team.listMembers.mockResolvedValue([
      { userId: 'u', firstName: 'Leila', lastName: 'Trabelsi', profileId: 'chef', profileName: 'Chef de chantier', allWorksites: false },
    ]);

    await expect(read.execute(new GetWorksiteMembersQuery('ws', true))).resolves.toEqual([
      { userId: 'u', firstName: 'Leila', lastName: 'Trabelsi', profileName: 'Chef de chantier', allWorksites: false },
    ]);
    expect(team.listMembers).toHaveBeenLastCalledWith('ws', { staffOnly: true });
  });

  it('replaces them, each once with the last profile sent, through the access module', async () => {
    plans.findPeriod.mockResolvedValue({ start: null, end: null });
    team.findActiveUserIds.mockResolvedValue(['a', 'b']);
    team.findProfileIds.mockResolvedValue(['lead', 'chef']);

    await set.execute(
      new SetWorksiteMembersCommand('org', 'caller', 'ws', [
        { userId: 'a', profileId: 'chef' },
        { userId: 'b', profileId: 'chef' },
        { userId: 'a', profileId: 'lead' },
      ]),
    );

    // Written by the access module's one path, with the caller — and its rules.
    expect(access.setWorksiteMembers).toHaveBeenCalledWith({ id: 'caller', organizationId: 'org' }, 'ws', [
      { userId: 'a', profileId: 'lead' },
      { userId: 'b', profileId: 'chef' },
    ]);
  });

  it('refuses a profile that is not one of the organization’s', async () => {
    plans.findPeriod.mockResolvedValue({ start: null, end: null });
    team.findActiveUserIds.mockResolvedValue(['a']);
    team.findProfileIds.mockResolvedValue([]);

    await expect(
      set.execute(new SetWorksiteMembersCommand('org', 'caller', 'ws', [{ userId: 'a', profileId: 'x' }])),
    ).rejects.toBeInstanceOf(UnknownAccessProfileException);
    expect(access.setWorksiteMembers).not.toHaveBeenCalled();
  });

  it('refuses an account that is unknown, inactive or another organization’s', async () => {
    plans.findPeriod.mockResolvedValue({ start: null, end: null });
    team.findActiveUserIds.mockResolvedValue(['a']);

    await expect(
      set.execute(
        new SetWorksiteMembersCommand('org', 'caller', 'ws', [
          { userId: 'a', profileId: 'p' },
          { userId: 'b', profileId: 'p' },
        ]),
      ),
    ).rejects.toBeInstanceOf(InvalidWorksiteMembersException);
    expect(access.setWorksiteMembers).not.toHaveBeenCalled();
  });

  it('answers 404 for an unknown worksite', async () => {
    plans.findPeriod.mockResolvedValue(null);

    await expect(set.execute(new SetWorksiteMembersCommand('org', 'caller', 'x', []))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });
});
