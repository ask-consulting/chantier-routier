import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Post, Put, Query } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IMeasurementStatement, Permission, UserRole } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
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
  AdjustMeasurementLineDto,
  CreateMeasurementStatementDto,
  MeasurementTransitionDto,
  OfflineSignatureDto,
  ReturnMeasurementStatementDto,
} from './measurement.dto';

const QUANTITIES = 'Quantities only: no price nor amount, whatever the caller may see.';

/**
 * A worksite's measurement statements (attachements, docs/02 §3.14): drawn up
 * by the company, signed by the client's side, frozen once signed.
 */
@ApiTags('Measurements')
@ApiBearerAuth()
@Controller()
export class MeasurementController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('worksites/:worksiteId/measurement-statements')
  @RequirePermissions(Permission.MEASUREMENT_READ)
  @ApiOperation({ summary: 'The statements of a worksite, latest first, without their lines' })
  list(@Param('worksiteId', UuidPipe) worksiteId: string): Promise<IMeasurementStatement[]> {
    return this.queryBus.execute(new GetMeasurementStatementsQuery(worksiteId));
  }

  @Post('worksites/:worksiteId/measurement-statements')
  @RequirePermissions(Permission.MEASUREMENT_MANAGE)
  @ApiOperation({
    summary: 'Draw up the next statement, to the day given',
    description:
      'It starts the day after the last one — the first, with the worksite. Its lines are proposed from the ' +
      'quantities recorded: everything done to its end, less what signed statements kept. A completed ' +
      `worksite still takes statements: the final account comes after the end. ${QUANTITIES}`,
  })
  @ApiResponse({ status: 400, description: 'A day before the period starts, or after tomorrow' })
  @ApiResponse({ status: 409, description: 'A statement of the worksite is not signed yet' })
  create(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('email') email: string | undefined,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: CreateMeasurementStatementDto,
  ): Promise<IMeasurementStatement> {
    return this.commandBus.execute(
      new CreateMeasurementStatementCommand(organizationId, worksiteId, dto.periodEnd, { id: userId, label: email ?? userId }),
    );
  }

  @Get('measurement-statements/:id')
  @WorksiteOf('measurementStatement')
  @RequirePermissions(Permission.MEASUREMENT_READ)
  @ApiOperation({
    summary: 'A statement with its lines',
    description:
      'The number, label and unit of the items it keeps — those only, not the rest of the schedule, which ' +
      `stays behind contract:read. A draft shows the proposals of the moment. ${QUANTITIES}`,
  })
  find(@Param('id', UuidPipe) id: string): Promise<IMeasurementStatement> {
    return this.queryBus.execute(new GetMeasurementStatementQuery(id));
  }

  @Put('measurement-statements/:id/lines/:contractItemId')
  @WorksiteOf('measurementStatement')
  @RequirePermissions(Permission.MEASUREMENT_MANAGE)
  @ApiOperation({
    summary: 'Keep another quantity of an item in a draft, with the reason',
    description: 'A quantity that parts from the proposal, or deducts, says why. All statements together keep at least 0 of an item.',
  })
  @ApiResponse({ status: 409, description: 'Changed meanwhile, or no longer a draft' })
  adjust(
    @CurrentUser('organizationId') organizationId: string,
    @Param('id', UuidPipe) id: string,
    @Param('contractItemId', UuidPipe) contractItemId: string,
    @Body() dto: AdjustMeasurementLineDto,
  ): Promise<IMeasurementStatement> {
    return this.commandBus.execute(new AdjustMeasurementLineCommand(organizationId, id, contractItemId, dto));
  }

  @Delete('measurement-statements/:id/lines/:contractItemId')
  @WorksiteOf('measurementStatement')
  @RequirePermissions(Permission.MEASUREMENT_MANAGE)
  @ApiOperation({ summary: 'Drop an adjustment of a draft: the line follows the proposal again' })
  reset(
    @CurrentUser('organizationId') organizationId: string,
    @Param('id', UuidPipe) id: string,
    @Param('contractItemId', UuidPipe) contractItemId: string,
    @Query() query: MeasurementTransitionDto,
  ): Promise<IMeasurementStatement> {
    return this.commandBus.execute(new ResetMeasurementLineCommand(organizationId, id, contractItemId, query.version));
  }

  @Delete('measurement-statements/:id')
  @WorksiteOf('measurementStatement')
  @RequirePermissions(Permission.MEASUREMENT_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a draft; its number is given to the next one' })
  remove(
    @CurrentUser('organizationId') organizationId: string,
    @Param('id', UuidPipe) id: string,
    @Query() query: MeasurementTransitionDto,
  ): Promise<void> {
    return this.commandBus.execute(new DeleteMeasurementStatementCommand(organizationId, id, query.version));
  }

  @Post('measurement-statements/:id/submit')
  @WorksiteOf('measurementStatement')
  @RequirePermissions(Permission.MEASUREMENT_MANAGE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Submit a draft to the client’s side: the company no longer changes it',
    description: 'Every line is kept with the proposal of this moment. A negative proposal left as it is needs a reason first.',
  })
  submit(
    @CurrentUser('organizationId') organizationId: string,
    @Param('id', UuidPipe) id: string,
    @Body() dto: MeasurementTransitionDto,
  ): Promise<IMeasurementStatement> {
    return this.commandBus.execute(new SubmitMeasurementStatementCommand(organizationId, id, dto.version));
  }

  @Post('measurement-statements/:id/return')
  @WorksiteOf('measurementStatement')
  @RequirePermissions(Permission.MEASUREMENT_MANAGE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Take a submitted statement back to draft, with the reason' })
  takeBack(
    @CurrentUser('organizationId') organizationId: string,
    @Param('id', UuidPipe) id: string,
    @Body() dto: ReturnMeasurementStatementDto,
  ): Promise<IMeasurementStatement> {
    return this.commandBus.execute(new ReturnMeasurementStatementCommand(organizationId, id, dto.version, dto.reason));
  }

  @Post('measurement-statements/:id/signature')
  @WorksiteOf('measurementStatement')
  @RequirePermissions(Permission.MEASUREMENT_SIGN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sign a submitted statement, for the client',
    description: 'The engineer’s own account only. The company’s staff never sign, whatever their profile.',
  })
  @ApiResponse({ status: 403, description: 'Not the engineer’s account' })
  sign(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('email') email: string | undefined,
    @CurrentUser('role') role: UserRole,
    @CurrentUser('external') external: boolean,
    @Param('id', UuidPipe) id: string,
    @Body() dto: MeasurementTransitionDto,
  ): Promise<IMeasurementStatement> {
    return this.commandBus.execute(
      new SignMeasurementStatementCommand(organizationId, id, dto.version, { id: userId, label: email ?? userId, role, external }),
    );
  }

  @Post('measurement-statements/:id/offline-signature')
  @WorksiteOf('measurementStatement')
  @RequirePermissions(Permission.MEASUREMENT_MANAGE)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Record a signature given outside Chantia — on paper — with the signer’s name and why',
    description: 'An administrator of the company only. Shown as an offline signature, never as the engineer’s own; logged.',
  })
  @ApiResponse({ status: 403, description: 'Not an administrator' })
  signOffline(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('email') email: string | undefined,
    @CurrentUser('role') role: UserRole,
    @CurrentUser('external') external: boolean,
    @Param('id', UuidPipe) id: string,
    @Body() dto: OfflineSignatureDto,
  ): Promise<IMeasurementStatement> {
    return this.commandBus.execute(
      new RecordOfflineSignatureCommand(organizationId, id, dto.version, { id: userId, label: email ?? userId, role, external }, {
        signerName: dto.signerName,
        reason: dto.reason,
      }),
    );
  }
}
