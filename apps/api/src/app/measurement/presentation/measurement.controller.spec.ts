import { UNNAMED_AUTHOR } from '@shared/accounts/named-author';
import { ExecutionContext, ForbiddenException, Logger, UnauthorizedException } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Reflector } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IMeasurementStatement, MeasurementStatus, Permission, SignatureMode, UserRole } from '@chantia/shared';
import { PERMISSIONS_KEY, WORKSITE_OF_KEY } from '@shared/auth/require-permissions.decorator';
import { AUTH_USER_KEY } from '@shared/auth/authenticated-user';
import { PermissionsGuard } from '@shared/auth/permissions.guard';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { ContractController } from '../../contract/presentation/contract.controller';
import {
  AdjustMeasurementLineHandler,
  CreateMeasurementStatementHandler,
  DeleteMeasurementStatementHandler,
  GetMeasurementStatementHandler,
  GetMeasurementStatementsHandler,
  RecordOfflineSignatureHandler,
  ResetMeasurementLineHandler,
  ReturnMeasurementStatementHandler,
  SignMeasurementStatementHandler,
  SubmitMeasurementStatementHandler,
} from '../application/measurement.handlers';
import {
  AdjustMeasurementLineCommand,
  CreateMeasurementStatementCommand,
  DeleteMeasurementStatementCommand,
  GetMeasurementStatementQuery,
  GetMeasurementStatementsQuery,
  RecordOfflineSignatureCommand,
  ResetMeasurementLineCommand,
  ReturnMeasurementStatementCommand,
  SignMeasurementStatementCommand,
  SubmitMeasurementStatementCommand,
} from '../application/measurement.messages';
import { OfflineSignatureNotAllowedException, SignatureNotAllowedException } from '../domain/measurement.exceptions';
import type { MeasurementPort } from '../domain/measurement.port';
import { MeasurementController } from './measurement.controller';

const statement: IMeasurementStatement = {
  id: 'ms-1',
  worksiteId: 'ws-1',
  number: 2,
  periodStart: '2026-11-01',
  periodEnd: '2026-11-30',
  status: MeasurementStatus.SUBMITTED,
  version: 4,
  createdByLabel: 'conducteur@example.test',
  submittedAt: '2026-12-01T08:00:00.000Z',
  signedAt: null,
  signatureMode: null,
  signerName: null,
  signatureReason: null,
  recordedByLabel: null,
  returnReason: null,
  lines: [],
};

let port: { [K in keyof MeasurementPort]: ReturnType<typeof vi.fn> };
/** Identity's names of the company's active accounts: u-1 and u-2; x-9 deactivated. */
const accounts = {
  activeNames: vi.fn(async (ids: readonly string[]) =>
    [
      { id: 'u-1', firstName: 'Amel', lastName: 'Ben Salah' },
      { id: 'u-2', firstName: 'Karim', lastName: 'Jaziri' },
      { id: 'u-3', firstName: ' ', lastName: '' },
    ].filter((account) => ids.includes(account.id)),
  ),
};

function controller(): MeasurementController {
  const handlers = new Map<unknown, { execute: (message: never) => unknown }>([
    [GetMeasurementStatementsQuery, new GetMeasurementStatementsHandler(port as never)],
    [GetMeasurementStatementQuery, new GetMeasurementStatementHandler(port as never)],
    [CreateMeasurementStatementCommand, new CreateMeasurementStatementHandler(port as never, accounts)],
    [AdjustMeasurementLineCommand, new AdjustMeasurementLineHandler(port as never)],
    [ResetMeasurementLineCommand, new ResetMeasurementLineHandler(port as never)],
    [DeleteMeasurementStatementCommand, new DeleteMeasurementStatementHandler(port as never)],
    [SubmitMeasurementStatementCommand, new SubmitMeasurementStatementHandler(port as never)],
    [ReturnMeasurementStatementCommand, new ReturnMeasurementStatementHandler(port as never)],
    [SignMeasurementStatementCommand, new SignMeasurementStatementHandler()],
    [RecordOfflineSignatureCommand, new RecordOfflineSignatureHandler(port as never, accounts)],
  ]);
  const bus = { execute: (message: object) => handlers.get(message.constructor)!.execute(message as never) };
  return new MeasurementController(bus as unknown as QueryBus, bus as unknown as CommandBus);
}

beforeEach(() => {
  port = {
    list: vi.fn(async () => [statement]),
    find: vi.fn(async () => statement),
    create: vi.fn(async () => statement),
    adjustLine: vi.fn(async () => statement),
    resetLine: vi.fn(async () => statement),
    deleteDraft: vi.fn(async () => undefined),
    submit: vi.fn(async () => statement),
    takeBack: vi.fn(async () => statement),
    signOffline: vi.fn(async () => ({ ...statement, status: MeasurementStatus.SIGNED, signatureMode: SignatureMode.OFFLINE })),
  };
});

describe('MeasurementController', () => {
  it('draws up a statement in the caller’s company, under the name the company sees — never an email', async () => {
    await controller().create('org-1', 'u-1', 'ws-1', { periodEnd: '2026-11-30' });
    expect(port.create).toHaveBeenCalledWith('org-1', 'ws-1', '2026-11-30', { id: 'u-1', label: 'Amel Ben Salah' });
  });

  it('keeps a neutral label for an account that shows no name — still not its email', async () => {
    await controller().create('org-1', 'u-3', 'ws-1', { periodEnd: '2026-11-30' });
    expect(port.create).toHaveBeenCalledWith('org-1', 'ws-1', '2026-11-30', { id: 'u-3', label: UNNAMED_AUTHOR });
  });

  it('lets an account deactivated meanwhile write nothing', async () => {
    await expect(controller().create('org-1', 'x-9', 'ws-1', { periodEnd: '2026-11-30' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(port.create).not.toHaveBeenCalled();
  });

  it('answers 404 on a statement that is not there', async () => {
    port.find.mockResolvedValueOnce(null);
    await expect(controller().find('ms-x')).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('trims the reason of an adjustment, and takes a blank one for none', async () => {
    await controller().adjust('org-1', 'ms-1', 'ci-1', { version: 4, quantity: 380, note: '  métré contradictoire ' });
    expect(port.adjustLine).toHaveBeenLastCalledWith('org-1', 'ms-1', 'ci-1', { version: 4, quantity: 380, note: 'métré contradictoire' });
    await controller().adjust('org-1', 'ms-1', 'ci-1', { version: 5, quantity: 400, note: '   ' });
    expect(port.adjustLine).toHaveBeenLastCalledWith('org-1', 'ms-1', 'ci-1', { version: 5, quantity: 400, note: null });
  });

  it('passes the version read to every change of status', async () => {
    await controller().submit('org-1', 'ms-1', { version: 4 });
    expect(port.submit).toHaveBeenCalledWith('org-1', 'ms-1', 4);
    await controller().takeBack('org-1', 'ms-1', { version: 5, reason: ' quantités à revoir ' });
    expect(port.takeBack).toHaveBeenCalledWith('org-1', 'ms-1', 5, 'quantités à revoir');
    await controller().remove('org-1', 'ms-1', { version: 6 });
    expect(port.deleteDraft).toHaveBeenCalledWith('org-1', 'ms-1', 6);
    await controller().reset('org-1', 'ms-1', 'ci-1', { version: 7 });
    expect(port.resetLine).toHaveBeenCalledWith('org-1', 'ms-1', 'ci-1', 7);
  });

  it('refuses the signature to the company’s staff, even holding measurement:sign — and writes nothing', async () => {
    for (const role of [UserRole.ADMIN, UserRole.SITE_MANAGER, UserRole.FOREMAN]) {
      await expect(controller().sign('org-1', 'u-1', role, false, 'ms-1', { version: 4 })).rejects.toBeInstanceOf(
        SignatureNotAllowedException,
      );
    }
    expect(port.signOffline).not.toHaveBeenCalled();
    expect(new SignatureNotAllowedException().kind).toBe('forbidden');
  });

  it('keeps the outside party’s signature closed until it opens with its own checks', async () => {
    await expect(controller().sign('org-1', 'x-1', UserRole.WORKER, true, 'ms-1', { version: 4 })).rejects.toBeInstanceOf(
      SignatureNotAllowedException,
    );
  });

  it('records an offline signature for an administrator only, trimmed, and logs it without the signer’s name', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const dto = { version: 4, signerName: '  Sami Trabelsi ', reason: ' visé sur papier en réunion de chantier ' };

    for (const [role, external] of [
      [UserRole.SITE_MANAGER, false],
      [UserRole.FOREMAN, false],
      [UserRole.ADMIN, true],
    ] as const) {
      await expect(controller().signOffline('org-1', 'u-2', role, external, 'ms-1', dto)).rejects.toBeInstanceOf(
        OfflineSignatureNotAllowedException,
      );
    }
    expect(port.signOffline).not.toHaveBeenCalled();

    await controller().signOffline('org-1', 'u-1', UserRole.ADMIN, false, 'ms-1', dto);
    expect(port.signOffline).toHaveBeenCalledWith(
      'org-1',
      'ms-1',
      4,
      { id: 'u-1', label: 'Amel Ben Salah' },
      { signerName: 'Sami Trabelsi', reason: 'visé sur papier en réunion de chantier' },
    );
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]![0])).toMatch(/offline signature recorded: .*statement=ms-1 .*by=u-1/);
    expect(String(log.mock.calls[0]![0])).not.toContain('Trabelsi');
    log.mockRestore();
  });

  it.each([
    ['list', Permission.MEASUREMENT_READ, undefined],
    ['find', Permission.MEASUREMENT_READ, 'measurementStatement'],
    ['create', Permission.MEASUREMENT_MANAGE, undefined],
    ['adjust', Permission.MEASUREMENT_MANAGE, 'measurementStatement'],
    ['reset', Permission.MEASUREMENT_MANAGE, 'measurementStatement'],
    ['remove', Permission.MEASUREMENT_MANAGE, 'measurementStatement'],
    ['submit', Permission.MEASUREMENT_MANAGE, 'measurementStatement'],
    ['takeBack', Permission.MEASUREMENT_MANAGE, 'measurementStatement'],
    ['sign', Permission.MEASUREMENT_SIGN, 'measurementStatement'],
    ['signOffline', Permission.MEASUREMENT_MANAGE, 'measurementStatement'],
  ] as const)('guards %s with %s', (method, permission, resource) => {
    const reflector = new Reflector();
    const handler = MeasurementController.prototype[method];
    expect(reflector.get(PERMISSIONS_KEY, handler)).toEqual([permission]);
    expect(reflector.get(WORKSITE_OF_KEY, handler)?.resource).toBe(resource);
  });

  /**
   * The exception to the linear view's rule (docs/09): a statement shows the
   * words of the items it keeps to whoever reads statements — and the
   * schedule itself stays behind contract:read.
   */
  it('with measurement:read alone, the schedule is refused and the statement is read', async () => {
    const worksiteId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const held = [Permission.WORKSITE_READ, Permission.MEASUREMENT_READ];
    const grants = { grantFor: vi.fn(async () => ({ accesses: [{ permissions: held, allWorksites: false, worksiteIds: [worksiteId] }] })) };
    const locator = { worksiteOf: vi.fn(async () => worksiteId) };
    const guard = new PermissionsGuard(new Reflector(), grants as never, locator as never);
    const context = (handler: unknown, owner: unknown, params: object) =>
      ({
        getHandler: () => handler,
        getClass: () => owner,
        switchToHttp: () => ({ getRequest: () => ({ [AUTH_USER_KEY]: { id: 'u-9', role: UserRole.WORKER }, params }) }),
      }) as unknown as ExecutionContext;

    await expect(guard.canActivate(context(ContractController.prototype.list, ContractController, { worksiteId }))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      guard.canActivate(context(MeasurementController.prototype.find, MeasurementController, { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' })),
    ).resolves.toBe(true);
    await expect(controller().find('ms-1')).resolves.toMatchObject({ id: 'ms-1', lines: [] });
  });
});
