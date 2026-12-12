import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { grantAllows, IAccessGrant, IExpense, IExpenseEquipment, IExpenseReceipt, IExpenseWorker, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import type { RecordedExpenseResult } from '../application/expense.handlers';
import {
  CancelExpenseCommand,
  GetExpenseEquipmentQuery,
  GetExpenseReceiptQuery,
  GetExpensesQuery,
  GetExpenseWorkersQuery,
  GetMyExpensesQuery,
  RecordExpenseCommand,
} from '../application/expense.messages';
import { CancelExpenseDto, RecordExpenseDto } from './expense.dto';

/** What is paid on a worksite. Amounts: read under `expense:read`, or one's own. */
@ApiTags('Expenses')
@ApiBearerAuth()
@Controller()
export class ExpenseController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('worksites/:worksiteId/expenses')
  @RequirePermissions(Permission.EXPENSE_READ)
  @ApiOperation({ summary: 'The expenses of a worksite, latest first, cancelled ones included' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  list(@Param('worksiteId', UuidPipe) worksiteId: string): Promise<IExpense[]> {
    return this.queryBus.execute(new GetExpensesQuery(worksiteId));
  }

  @Get('worksites/:worksiteId/expenses/mine')
  @RequirePermissions(Permission.EXPENSE_RECORD)
  @ApiOperation({ summary: 'The expenses the caller entered on this worksite: what one who records sees of their own' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  mine(@Param('worksiteId', UuidPipe) worksiteId: string, @CurrentUser('id') userId: string): Promise<IExpense[]> {
    return this.queryBus.execute(new GetMyExpensesQuery(worksiteId, userId));
  }

  @Get('worksites/:worksiteId/expenses/workers')
  @RequirePermissions(Permission.EXPENSE_RECORD)
  @ApiOperation({
    summary: 'Who an advance may be given to: the active workers of the worksite’s team, by name',
    description: 'Names — no rate, no contact: who records an expense does not hold `worker:read`. For two of the same name only, `qualification`, the trade on their file, or `alike` when it does not tell them apart.',
  })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  workers(@Param('worksiteId', UuidPipe) worksiteId: string): Promise<IExpenseWorker[]> {
    return this.queryBus.execute(new GetExpenseWorkersQuery(worksiteId));
  }

  @Get('worksites/:worksiteId/expenses/equipment')
  @RequirePermissions(Permission.EXPENSE_RECORD)
  @ApiOperation({
    summary: 'The machines a fuel or repair expense of that day may pay: those assigned to the worksite then',
    description: 'No price, no supplier: who records an expense does not hold `equipment:read`.',
  })
  @ApiQuery({ name: 'on', example: '2026-12-06', description: 'The day of the expense' })
  @ApiResponse({ status: 400, description: '`on` missing or not a day' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope' })
  equipment(@Param('worksiteId', UuidPipe) worksiteId: string, @Query('on') on: unknown): Promise<IExpenseEquipment[]> {
    return this.queryBus.execute(new GetExpenseEquipmentQuery(worksiteId, on));
  }

  @Get('expenses/:id/receipt')
  @WorksiteOf('expense')
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({
    summary: 'A short-lived link to the photo of the receipt',
    description: 'For `expense:read` on its worksite, or whoever entered it. Not readable through /files/:id.',
  })
  @ApiResponse({ status: 404, description: 'Unknown expense, another tenant’s, no receipt, or not the caller’s to read' })
  receipt(
    @Param('id', UuidPipe) id: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
  ): Promise<IExpenseReceipt> {
    return this.queryBus.execute(new GetExpenseReceiptQuery(id, userId, grant));
  }

  @Post('worksites/:worksiteId/expenses')
  @RequirePermissions(Permission.EXPENSE_RECORD)
  @ApiOperation({ summary: 'Record an expense paid on the worksite' })
  @ApiResponse({ status: 201, description: 'Recorded' })
  @ApiResponse({ status: 200, description: 'Already recorded under this `clientId`, with the same content: that expense' })
  @ApiResponse({ status: 400, description: 'A bad amount, day, kind, task, receipt or worker; a machine not assigned to this worksite that day, or on a kind that pays none (field `equipmentId`); `expenseSubcontractMismatch`: a contract on another kind' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, another tenant’s, or out of the caller’s scope; a contract unknown, of another worksite, or not read under `purchase:read`' })
  @ApiResponse({
    status: 409,
    description:
      'The `clientId` was used for other content (`expenses.errors.clientIdTaken`), or the receipt is already ' +
      'an expense’s — the expense looks recorded already (`expenses.errors.receiptTaken`, field `receiptFileId`)',
  })
  async record(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: RecordExpenseDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IExpense> {
    const { expense, replayed } = await this.commandBus.execute<RecordExpenseCommand, RecordedExpenseResult>(
      new RecordExpenseCommand(organizationId, worksiteId, userId, dto, grantAllows(grant, Permission.PURCHASE_READ, worksiteId)),
    );
    if (replayed) {
      reply.status(HttpStatus.OK);
    }
    return expense;
  }

  @Post('expenses/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @WorksiteOf('expense')
  @RequirePermissions(Permission.EXPENSE_MANAGE)
  @ApiOperation({ summary: 'Cancel an expense, with its reason: it stays, out of the costs' })
  @ApiResponse({ status: 404, description: 'Unknown expense, another tenant’s, or out of the caller’s scope' })
  @ApiResponse({ status: 409, description: 'Already cancelled' })
  cancel(@Param('id', UuidPipe) id: string, @CurrentUser('id') userId: string, @Body() dto: CancelExpenseDto): Promise<IExpense> {
    return this.commandBus.execute(new CancelExpenseCommand(id, userId, dto.reason));
  }
}
