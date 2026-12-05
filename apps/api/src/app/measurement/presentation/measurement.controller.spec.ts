import { UNNAMED_AUTHOR } from '@shared/accounts/named-author';
import { ExecutionContext, ForbiddenException, Logger, UnauthorizedException } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Reflector } from '@nestjs/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ExternalRole, IMeasurementStatement, MeasurementStatus, Permission, SignatureMode, UserRole } from '@chantia/shared';
import { PERMISSIONS_KEY, WORKSITE_OF_KEY } from '@shared/auth/require-permissions.decorator';
import { AUTH_USER_KEY, type AuthenticatedUser } from '@shared/auth/authenticated-user';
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
import {
  MeasurementReturnNotAllowedException,
  OfflineSignatureNotAllowedException,
  SignatureNotAllowedException,
} from '../domain/measurement.exceptions';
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
  returnedByLabel: null,
  returnedByEngineer: false,
  lines: [],
};

const DRAFT_TOO = [MeasurementStatus.DRAFT, MeasurementStatus.SUBMITTED, MeasurementStatus.SIGNED];
const OUTSIDE = [MeasurementStatus.SUBMITTED, MeasurementStatus.SIGNED];

/** A caller as the guard leaves it: staff by default, or an outside party in a role. */
const caller = (id: string, role: UserRole, externalRole: ExternalRole | null = null): AuthenticatedUser => ({
  id,
  organizationId: 'org-1',
  role,
  email: `${id}@example.test`,
  grant: { accesses: [] } as never,
  external: externalRole !== null,
  externalRole,
});
const ADMIN = caller('u-1', UserRole.ADMIN);
const ENGINEER = caller('e-1', UserRole.WORKER, ExternalRole.ENGINEER);

let port: { [K in keyof MeasurementPort]: ReturnType<typeof vi.fn> };
/** Identity's names of the company's active accounts: u-1 and u-2; x-9 deactivated. */
const accounts = {
  activeNames: vi.fn(async (ids: readonly string[]) =>
    [
      { id: 'u-1', firstName: 'Amel', lastName: 'Ben Salah' },
      { id: 'u-2', firstName: 'Karim', lastName: 'Jaziri' },
      { id: 'u-3', firstName: ' ', lastName: '' },
      { id: 'e-1', firstName: 'Nadia', lastName: 'Gharbi' },
      { id: 'l-1', firstName: 'Hela', lastName: 'Mansour' },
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
    [ReturnMeasurementStatementCommand, new ReturnMeasurementStatementHandler(port as never, accounts)],
    [SignMeasurementStatementCommand, new SignMeasurementStatementHandler(port as never, accounts)],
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
    signExternal: vi.fn(async () => ({ ...statement, status: MeasurementStatus.SIGNED, signatureMode: SignatureMode.EXTERNAL })),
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
    await expect(controller().find(false, 'ms-x')).rejects.toBeInstanceOf(ResourceNotFoundException);
  });

  it('shows an outside party what the statement claims — not the proposals, nor a return by the company', async () => {
    const inside = {
      ...statement,
      returnReason: 'erreur du pointeur',
      returnedByLabel: 'Karim Jaziri',
      returnedByEngineer: false,
      lines: [{ contractItemId: 'ci-1', number: '3.1', label: 'Couche de base', unit: 'm3', proposedQuantity: 300, quantity: 280, note: 'métré' }],
    };
    port.find.mockResolvedValue(inside);
    port.list.mockResolvedValue([inside]);
    port.signExternal.mockResolvedValue({ ...inside, status: MeasurementStatus.SIGNED });

    for (const seen of [await controller().find(true, 'ms-1'), (await controller().list(true, 'ws-1'))[0]!, await controller().sign(ENGINEER, 'ms-1', { version: 4 })]) {
      expect(seen).toMatchObject({ returnReason: null, returnedByLabel: null });
      expect(seen.lines?.[0]).not.toHaveProperty('proposedQuantity');
    }
    // The company reads it all.
    expect(await controller().find(false, 'ms-1')).toEqual(inside);
  });

  it('shows the company every statement, and an outside party none of its drafts', async () => {
    await controller().list(false, 'ws-1');
    expect(port.list).toHaveBeenLastCalledWith('ws-1', DRAFT_TOO);
    await controller().list(true, 'ws-1');
    expect(port.list).toHaveBeenLastCalledWith('ws-1', OUTSIDE);
    await controller().find(false, 'ms-1');
    expect(port.find).toHaveBeenLastCalledWith('ms-1', DRAFT_TOO);
    await controller().find(true, 'ms-1');
    expect(port.find).toHaveBeenLastCalledWith('ms-1', OUTSIDE);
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
    await controller().takeBack(ADMIN, 'ms-1', { version: 5, reason: ' quantités à revoir ' });
    expect(port.takeBack).toHaveBeenCalledWith('org-1', 'ms-1', 5, {
      reason: 'quantités à revoir',
      returner: { id: 'u-1', label: 'Amel Ben Salah' },
      byEngineer: false,
    });
    await controller().remove('org-1', 'ms-1', { version: 6 });
    expect(port.deleteDraft).toHaveBeenCalledWith('org-1', 'ms-1', 6);
    await controller().reset('org-1', 'ms-1', 'ci-1', { version: 7 });
    expect(port.resetLine).toHaveBeenCalledWith('org-1', 'ms-1', 'ci-1', 7);
  });

  it('refuses the signature to the company’s staff, even holding measurement:sign — and writes nothing', async () => {
    for (const role of [UserRole.ADMIN, UserRole.SITE_MANAGER, UserRole.FOREMAN]) {
      await expect(controller().sign(caller('u-1', role), 'ms-1', { version: 4 })).rejects.toBeInstanceOf(SignatureNotAllowedException);
    }
    expect(port.signOffline).not.toHaveBeenCalled();
    expect(port.signExternal).not.toHaveBeenCalled();
    expect(new SignatureNotAllowedException().kind).toBe('forbidden');
  });

  it('refuses the signature to an outside party in any other role than the engineer’s', async () => {
    for (const role of [ExternalRole.OWNER, ExternalRole.LABORATORY, ExternalRole.INSPECTOR]) {
      await expect(controller().sign(caller('l-1', UserRole.WORKER, role), 'ms-1', { version: 4 })).rejects.toBeInstanceOf(
        SignatureNotAllowedException,
      );
    }
    expect(port.signExternal).not.toHaveBeenCalled();
  });

  it('signs as the engineer, under the engineer’s name, and logs it', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await expect(controller().sign(ENGINEER, 'ms-1', { version: 4 })).resolves.toMatchObject({ signatureMode: SignatureMode.EXTERNAL });
    expect(port.signExternal).toHaveBeenCalledWith('org-1', 'ms-1', 4, { id: 'e-1', label: 'Nadia Gharbi' });
    expect(String(log.mock.calls[0]![0])).toMatch(/signed by the engineer: .*statement=ms-1 .*by=e-1/);
    log.mockRestore();
  });

  it('lets the engineer refuse a statement, named — and nobody else that way', async () => {
    await controller().refuse(ENGINEER, 'ms-1', { version: 4, reason: ' quantités de couche de base à revoir ' });
    expect(port.takeBack).toHaveBeenCalledWith('org-1', 'ms-1', 4, {
      reason: 'quantités de couche de base à revoir',
      returner: { id: 'e-1', label: 'Nadia Gharbi' },
      byEngineer: true,
    });
    port.takeBack.mockClear();
    for (const someone of [ADMIN, caller('l-1', UserRole.WORKER, ExternalRole.LABORATORY)]) {
      await expect(controller().refuse(someone, 'ms-1', { version: 4, reason: 'non' })).rejects.toBeInstanceOf(
        MeasurementReturnNotAllowedException,
      );
    }
    // The engineer refuses; taking back is the company's way.
    await expect(controller().takeBack(ENGINEER, 'ms-1', { version: 4, reason: 'non' })).rejects.toBeInstanceOf(
      MeasurementReturnNotAllowedException,
    );
    expect(port.takeBack).not.toHaveBeenCalled();
  });

  it('records an offline signature for an administrator only, trimmed, and logs it without the signer’s name', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const dto = { version: 4, signerName: '  Sami Trabelsi ', reason: ' visé sur papier en réunion de chantier ' };

    for (const someone of [
      caller('u-2', UserRole.SITE_MANAGER),
      caller('u-2', UserRole.FOREMAN),
      caller('u-2', UserRole.ADMIN, ExternalRole.ENGINEER),
    ]) {
      await expect(controller().signOffline(someone, 'ms-1', dto)).rejects.toBeInstanceOf(
        OfflineSignatureNotAllowedException,
      );
    }
    expect(port.signOffline).not.toHaveBeenCalled();

    await controller().signOffline(ADMIN, 'ms-1', dto);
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
    ['refuse', Permission.MEASUREMENT_SIGN, 'measurementStatement'],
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
    await expect(controller().find(false, 'ms-1')).resolves.toMatchObject({ id: 'ms-1', lines: [] });
  });
});
