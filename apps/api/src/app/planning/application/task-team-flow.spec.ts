import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IAccessGrant, PayBasis, PayMode, Permission, PlanNodeLevel } from '@chantia/shared';
import { MonthlyWorkerModeException } from '@shared/domain/exceptions/monthly-worker-mode.exception';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import {
  AlreadyOnTaskException,
  AlreadyOnWorksiteException,
  RateChangeInPastException,
  RateToSetException,
  TeamRateWithoutBudgetException,
  EquipmentNotOnWorksiteException,
  TaskNotAssignableException,
  TaskRateRequiredException,
  WorkerNotAvailableException,
  WorksitePayModeException,
} from '../domain/exceptions/worksite-plan.exceptions';
import {
  AssignTaskWorkerHandler,
  AttachWorksiteWorkerHandler,
  ChangeTaskWorkerRateHandler,
  ChangeWorksiteWorkerRateHandler,
  DetachWorksiteWorkerHandler,
  GetTaskTeamHandler,
  LinkTaskEquipmentHandler,
  RemoveTaskWorkerHandler,
  UnlinkTaskEquipmentHandler,
} from './task-team.handlers';
import {
  AssignTaskWorkerCommand,
  AttachWorksiteWorkerCommand,
  ChangeTaskWorkerRateCommand,
  ChangeWorksiteWorkerRateCommand,
  DetachWorksiteWorkerCommand,
  GetTaskTeamQuery,
  LinkTaskEquipmentCommand,
  RemoveTaskWorkerCommand,
  UnlinkTaskEquipmentCommand,
} from './task-team.messages';

const team = {
  findTask: vi.fn(),
  findActiveWorker: vi.fn(),
  findTeam: vi.fn(),
  isWorkerOnTask: vi.fn(),
  addWorker: vi.fn(),
  removeWorker: vi.fn(),
  findEquipmentAssignment: vi.fn(),
  isEquipmentOnTask: vi.fn(),
  linkEquipment: vi.fn(),
  unlinkEquipment: vi.fn(),
  isWorkerOnWorksite: vi.fn(),
  attachWorker: vi.fn(),
  detachWorker: vi.fn(),
  findTaskWorker: vi.fn(),
  findWorksiteWorker: vi.fn(),
  changeTaskWorkerRate: vi.fn(),
  changeWorksiteWorkerRate: vi.fn(),
};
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
const TASK = { worksiteId: 'ws', level: PlanNodeLevel.TASK };

/** The budget read on every worksite, on this one only, or nowhere; the pay read or not. */
const access = (budget: 'everywhere' | 'here' | 'none', pay = false): IAccessGrant => ({
  accesses: [
    { permissions: [Permission.WORKSITE_MANAGE, ...(pay ? [Permission.PAYROLL_READ] : [])], allWorksites: true, worksiteIds: [] },
    ...(budget === 'none'
      ? []
      : [
          {
            permissions: [Permission.BUDGET_READ],
            allWorksites: budget === 'everywhere',
            worksiteIds: budget === 'here' ? ['ws'] : [],
          },
        ]),
  ],
});
const EVERYWHERE = access('everywhere');
/** Reads the pay: the worker's own rate may come back from the file. */
const PAY = access('everywhere', true);

beforeEach(() => {
  vi.resetAllMocks();
  team.findTask.mockResolvedValue(TASK);
  team.findActiveWorker.mockResolvedValue({ hourlyRate: 6500, payBasis: PayBasis.HOUR, rate: 6500 });
  team.isWorkerOnTask.mockResolvedValue(false);
  team.addWorker.mockImplementation(async (row) => row);
});

describe('putting a worker on a task', () => {
  const assign = new AssignTaskWorkerHandler(team);
  const run = (data: object) =>
    assign.execute(new AssignTaskWorkerCommand('org', 't', { workerId: 'w', ...data } as never, PAY));

  it('proposes the worker’s rate by the hour, and a working day of it by the day', async () => {
    await run({ payMode: PayMode.HOUR });
    await run({ payMode: PayMode.DAY });

    expect(team.addWorker.mock.calls.map((call) => call[0].rate)).toEqual([6500, 52000]);
    expect(team.addWorker.mock.calls[0]?.[0]).toMatchObject({ organizationId: 'org', taskId: 't' });
  });

  it('puts a worker paid by the month on it by the month, at the file\'s salary — never another way, nor anybody else by the month', async () => {
    const monthly = { hourlyRate: null, payBasis: PayBasis.MONTH, rate: 1_300_000 };
    team.findActiveWorker.mockResolvedValue(monthly);
    // The salary is the file's: a rate given is not taken, and no budget is asked.
    await assign.execute(new AssignTaskWorkerCommand('org', 't', { workerId: 'w', payMode: PayMode.MONTH, rate: 1 } as never, access('none')));
    expect(team.addWorker.mock.calls[0]?.[0]).toMatchObject({ payMode: PayMode.MONTH, rate: 1_300_000 });

    for (const payMode of [PayMode.HOUR, PayMode.DAY, PayMode.TASK]) {
      await expect(run({ payMode, rate: 60000 })).rejects.toBeInstanceOf(MonthlyWorkerModeException);
    }
    team.findActiveWorker.mockResolvedValue({ hourlyRate: 6500, payBasis: PayBasis.HOUR, rate: 6500 });
    await expect(run({ payMode: PayMode.MONTH })).rejects.toBeInstanceOf(MonthlyWorkerModeException);
    expect(team.addWorker).toHaveBeenCalledOnce();
  });

  it('takes an agreed rate over the default', async () => {
    await run({ payMode: PayMode.DAY, rate: 60000 });

    expect(team.addWorker.mock.calls[0]?.[0].rate).toBe(60000);
  });

  it('wants the amount when paid by the task', async () => {
    await expect(run({ payMode: PayMode.TASK })).rejects.toBeInstanceOf(TaskRateRequiredException);

    await run({ payMode: PayMode.TASK, rate: 900000 });
    expect(team.addWorker).toHaveBeenCalledOnce();
  });

  it('refuses a phase, an unknown task, a worker gone or one already on it', async () => {
    team.findTask.mockResolvedValueOnce({ ...TASK, level: PlanNodeLevel.PHASE });
    await expect(run({ payMode: PayMode.HOUR })).rejects.toBeInstanceOf(TaskNotAssignableException);

    team.findTask.mockResolvedValueOnce(null);
    await expect(run({ payMode: PayMode.HOUR })).rejects.toBeInstanceOf(ResourceNotFoundException);

    team.findActiveWorker.mockResolvedValueOnce(null);
    await expect(run({ payMode: PayMode.HOUR })).rejects.toBeInstanceOf(
      WorkerNotAvailableException,
    );

    team.isWorkerOnTask.mockResolvedValueOnce(true);
    await expect(run({ payMode: PayMode.HOUR })).rejects.toBeInstanceOf(AlreadyOnTaskException);

    expect(team.addWorker).not.toHaveBeenCalled();
  });

  it('takes a worker off, and answers 404 when there was nothing to take off', async () => {
    const remove = new RemoveTaskWorkerHandler(team);
    team.removeWorker.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await remove.execute(new RemoveTaskWorkerCommand('a'));
    await expect(remove.execute(new RemoveTaskWorkerCommand('b'))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });
});

describe('putting a machine on a task', () => {
  const link = new LinkTaskEquipmentHandler(team);
  const run = () => link.execute(new LinkTaskEquipmentCommand('org', 't', 'booking'));

  it('links a machine booked on the same worksite', async () => {
    team.findEquipmentAssignment.mockResolvedValue({ worksiteId: 'ws' });
    team.isEquipmentOnTask.mockResolvedValue(false);

    await run();

    expect(team.linkEquipment).toHaveBeenCalledWith('org', 't', 'booking');
  });

  it('refuses a machine booked elsewhere, or not at all, or already there', async () => {
    team.findEquipmentAssignment.mockResolvedValueOnce({ worksiteId: 'other' });
    await expect(run()).rejects.toBeInstanceOf(EquipmentNotOnWorksiteException);

    team.findEquipmentAssignment.mockResolvedValueOnce(null);
    await expect(run()).rejects.toBeInstanceOf(EquipmentNotOnWorksiteException);

    team.findEquipmentAssignment.mockResolvedValueOnce({ worksiteId: 'ws' });
    team.isEquipmentOnTask.mockResolvedValueOnce(true);
    await expect(run()).rejects.toBeInstanceOf(AlreadyOnTaskException);

    expect(team.linkEquipment).not.toHaveBeenCalled();
  });

  it('unlinks, and answers 404 when there was nothing to unlink', async () => {
    const unlink = new UnlinkTaskEquipmentHandler(team);
    team.unlinkEquipment.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await unlink.execute(new UnlinkTaskEquipmentCommand('a'));
    await expect(unlink.execute(new UnlinkTaskEquipmentCommand('b'))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });
});

describe('reading who works on the tasks', () => {
  const read = new GetTaskTeamHandler(plans, team);
  const TEAM = {
    workers: [
      {
        id: 'a',
        taskId: 't',
        workerId: 'w',
        workerName: 'K',
        qualification: null,
        payMode: PayMode.DAY,
        rate: 52000,
      },
    ],
    equipment: [],
    crew: [
      {
        id: 'c',
        worksiteId: 'ws',
        workerId: 'g',
        workerName: 'Gardien',
        qualification: null,
        payMode: PayMode.DAY,
        rate: 40000,
      },
    ],
  };

  it('shows rates to whoever reads budgets, and to nobody else', async () => {
    plans.findPeriod.mockResolvedValue({ start: null, end: null });
    team.findTeam.mockResolvedValue(TEAM);

    expect((await read.execute(new GetTaskTeamQuery('ws', true))).workers[0]).toHaveProperty(
      'rate',
      52000,
    );
    const withheld = await read.execute(new GetTaskTeamQuery('ws', false));
    expect(withheld.workers[0]).not.toHaveProperty('rate');
    expect(withheld.crew[0]).not.toHaveProperty('rate');
  });

  it('answers 404 for a worksite the caller cannot see', async () => {
    plans.findPeriod.mockResolvedValue(null);

    await expect(read.execute(new GetTaskTeamQuery('x', true))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });
});

describe('a team’s rate is money', () => {
  const assign = new AssignTaskWorkerHandler(team);
  const as = (grant: IAccessGrant, data: object) =>
    assign.execute(new AssignTaskWorkerCommand('org', 't', { workerId: 'w', ...data } as never, grant));

  it('copies the worker’s rate only for whoever reads the pay — the budget everywhere is not enough', async () => {
    await expect(as(access('here'), { payMode: PayMode.DAY })).rejects.toBeInstanceOf(RateToSetException);
    await expect(as(access('none'), { payMode: PayMode.DAY })).rejects.toBeInstanceOf(RateToSetException);
    await expect(as(EVERYWHERE, { payMode: PayMode.DAY })).rejects.toBeInstanceOf(RateToSetException);
    expect(team.addWorker).not.toHaveBeenCalled();
    await expect(as(PAY, { payMode: PayMode.DAY })).resolves.toHaveProperty('rate', 52000);
  });

  it('asks for a rate when the worker’s is still to be set', async () => {
    team.findActiveWorker.mockResolvedValue({ hourlyRate: null });

    await expect(as(PAY, { payMode: PayMode.HOUR })).rejects.toBeInstanceOf(RateToSetException);
  });

  it('takes a rate given with the worksite’s budget, and refuses one given without', async () => {
    const line = await as(access('here'), { payMode: PayMode.DAY, rate: 60000 });
    expect(line).toHaveProperty('rate', 60000);

    await expect(as(access('none'), { payMode: PayMode.DAY, rate: 60000 })).rejects.toBeInstanceOf(
      TeamRateWithoutBudgetException,
    );
  });

  it('answers without the rate to whoever does not read that budget', async () => {
    const attach = new AttachWorksiteWorkerHandler(plans, team);
    plans.findPeriod.mockResolvedValue({ start: null, end: null });
    team.isWorkerOnWorksite.mockResolvedValue(false);
    team.attachWorker.mockImplementation(async (row) => row);
    const elsewhere: IAccessGrant = {
      accesses: [
        { permissions: [Permission.WORKSITE_MANAGE], allWorksites: true, worksiteIds: [] },
        { permissions: [Permission.BUDGET_READ], allWorksites: false, worksiteIds: ['other'] },
      ],
    };

    await expect(
      attach.execute(new AttachWorksiteWorkerCommand('org', 'ws', { workerId: 'g', payMode: PayMode.DAY } as never, elsewhere)),
    ).rejects.toBeInstanceOf(RateToSetException);
    const line = await attach.execute(
      new AttachWorksiteWorkerCommand('org', 'ws', { workerId: 'g', payMode: PayMode.DAY } as never, PAY),
    );
    expect(line).toHaveProperty('rate', 52000);
  });
});

describe('attaching a worker to the worksite, on no task', () => {
  const attach = new AttachWorksiteWorkerHandler(plans, team);
  const run = (data: object) =>
    attach.execute(new AttachWorksiteWorkerCommand('org', 'ws', { workerId: 'g', ...data } as never, PAY));

  beforeEach(() => {
    plans.findPeriod.mockResolvedValue({ start: null, end: null });
    team.isWorkerOnWorksite.mockResolvedValue(false);
    team.attachWorker.mockImplementation(async (row) => row);
  });

  it('pays by the day or the hour, the worker’s rate by default, an agreed one otherwise', async () => {
    await run({ payMode: PayMode.DAY });
    await run({ payMode: PayMode.HOUR, rate: 7000 });

    expect(team.attachWorker.mock.calls.map((call) => [call[0].payMode, call[0].rate])).toEqual([
      [PayMode.DAY, 52000],
      [PayMode.HOUR, 7000],
    ]);
    expect(team.attachWorker.mock.calls[0]?.[0]).toMatchObject({ organizationId: 'org', worksiteId: 'ws' });
  });

  it('refuses a lump sum: there is no task to agree it for', async () => {
    await expect(run({ payMode: PayMode.TASK, rate: 1000 })).rejects.toBeInstanceOf(
      WorksitePayModeException,
    );
  });

  it('refuses an unknown worksite, an unknown worker, and a second attachment', async () => {
    plans.findPeriod.mockResolvedValueOnce(null);
    await expect(run({ payMode: PayMode.DAY })).rejects.toBeInstanceOf(ResourceNotFoundException);

    team.findActiveWorker.mockResolvedValueOnce(null);
    await expect(run({ payMode: PayMode.DAY })).rejects.toBeInstanceOf(WorkerNotAvailableException);

    team.isWorkerOnWorksite.mockResolvedValueOnce(true);
    await expect(run({ payMode: PayMode.DAY })).rejects.toBeInstanceOf(AlreadyOnWorksiteException);
  });

  it('detaches, and says so when there was nothing to detach', async () => {
    const detach = new DetachWorksiteWorkerHandler(team);
    team.detachWorker.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await detach.execute(new DetachWorksiteWorkerCommand('c'));
    await expect(detach.execute(new DetachWorksiteWorkerCommand('x'))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
  });
});

describe('raising a worker on a task or on the worksite', () => {
  const onTask = new ChangeTaskWorkerRateHandler(team);
  const onWorksite = new ChangeWorksiteWorkerRateHandler(team);
  const ASSIGNMENT = {
    id: 'a',
    organizationId: 'org',
    workerId: 'w',
    worksiteId: 'ws',
    taskId: 't',
    payMode: PayMode.DAY,
    rate: 52000,
  };
  const TODAY = new Date().toISOString().slice(0, 10);

  beforeEach(() => {
    team.findTaskWorker.mockResolvedValue(ASSIGNMENT);
    team.findWorksiteWorker.mockResolvedValue({ ...ASSIGNMENT, id: 'c', taskId: null });
    team.changeTaskWorkerRate.mockImplementation(async (_a, change) => change);
    team.changeWorksiteWorkerRate.mockImplementation(async (_a, change) => change);
  });

  it('never raises, nor takes to or from the month, the assignment of a worker paid by the month: the salary is the file\'s', async () => {
    team.findTaskWorker.mockResolvedValue({ ...ASSIGNMENT, payMode: PayMode.MONTH, rate: 1_300_000 });
    await expect(onTask.execute(new ChangeTaskWorkerRateCommand('a', { rate: 1_400_000 }, 'u'))).rejects.toBeInstanceOf(MonthlyWorkerModeException);
    await expect(onWorksite.execute(new ChangeWorksiteWorkerRateCommand('c', { rate: 1_400_000, payMode: PayMode.MONTH }, 'u'))).rejects.toBeInstanceOf(
      MonthlyWorkerModeException,
    );
    expect(team.changeTaskWorkerRate).not.toHaveBeenCalled();
    expect(team.changeWorksiteWorkerRate).not.toHaveBeenCalled();
  });

  it('applies from today by default, keeps the way of paying, and trims the reason', async () => {
    await onTask.execute(
      new ChangeTaskWorkerRateCommand('a', { rate: 56000, reason: '  Ancienneté  ' }, 'u'),
    );

    expect(team.changeTaskWorkerRate).toHaveBeenCalledWith(ASSIGNMENT, {
      payMode: PayMode.DAY,
      rate: 56000,
      effectiveFrom: TODAY,
      reason: 'Ancienneté',
      changedById: 'u',
    });
  });

  it('takes a later start, and a new way of paying', async () => {
    await onTask.execute(
      new ChangeTaskWorkerRateCommand('a', { rate: 7000, payMode: PayMode.HOUR, effectiveFrom: '2999-01-01' }),
    );

    expect(team.changeTaskWorkerRate.mock.calls[0]?.[1]).toMatchObject({
      payMode: PayMode.HOUR,
      effectiveFrom: '2999-01-01',
      reason: null,
    });
  });

  it('never starts a raise in the past', async () => {
    await expect(
      onTask.execute(new ChangeTaskWorkerRateCommand('a', { rate: 1, effectiveFrom: '2000-01-01' })),
    ).rejects.toBeInstanceOf(RateChangeInPastException);
  });

  it('keeps the worksite by the day or the hour', async () => {
    await onWorksite.execute(new ChangeWorksiteWorkerRateCommand('c', { rate: 60000 }));
    expect(team.changeWorksiteWorkerRate).toHaveBeenCalledTimes(1);

    await expect(
      onWorksite.execute(new ChangeWorksiteWorkerRateCommand('c', { rate: 1, payMode: PayMode.TASK })),
    ).rejects.toBeInstanceOf(WorksitePayModeException);
  });

  it('answers 404 for an assignment that is not there', async () => {
    team.findTaskWorker.mockResolvedValue(null);
    team.findWorksiteWorker.mockResolvedValue(null);
    await expect(onTask.execute(new ChangeTaskWorkerRateCommand('x', { rate: 1 }))).rejects.toBeInstanceOf(
      ResourceNotFoundException,
    );
    await expect(
      onWorksite.execute(new ChangeWorksiteWorkerRateCommand('x', { rate: 1 })),
    ).rejects.toBeInstanceOf(ResourceNotFoundException);
  });
});
