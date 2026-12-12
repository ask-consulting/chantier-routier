import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { grantAllows, grantAllowsCompanyWide, IAccessGrant, IRateChange, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { RunOnce } from '@shared/resend';
import { GetWorkerRateHistoryQuery } from '../../application/queries/get-worker-rate-history.query';
import { SearchResult } from '@shared/domain/search.types';
import { CreateWorkerCommand } from '../../application/commands/create-worker.command';
import { DeleteWorkerCommand } from '../../application/commands/delete-worker.command';
import { UpdateWorkerCommand } from '../../application/commands/update-worker.command';
import { GetWorkerByIdQuery } from '../../application/queries/get-worker-by-id.query';
import { GetWorkersQuery } from '../../application/queries/get-workers.query';
import { Worker } from '../../domain/entities/worker.entity';
import { CreateWorkerDto } from '../dto/create-worker.dto';
import { GetWorkersDto } from '../dto/get-workers.dto';
import { PaginatedWorkerResponseDto } from '../dto/paginated-worker-response.dto';
import { UpdateWorkerDto } from '../dto/update-worker.dto';
import { WorkerResponseDto } from '../dto/worker-response.dto';
import { UuidPipe } from '@shared/validation/uuid';
import { RateWithoutPayrollException } from '../../domain/exceptions/rate-without-payroll.exception';

/**
 * The payroll: the people whose hours cost money, whether or not they can sign
 * in. Most of them never will — a worksite crew has few smartphones — and that
 * is exactly why this resource is not `users`.
 *
 * Reads carry no tenant parameter: the Prisma layer scopes them to the caller's
 * organization from the verified token (see docs/09-multi-tenant.md). Only the
 * creation names it, because the row itself has to hold one.
 */
/** A rate is the pay's: setting one takes `payroll:manage` (docs/21), a creation or an update that sends one. */
function assertMaySetRate(grant: IAccessGrant, dto: { hourlyRate?: number; pay?: object }): void {
  if ((dto.hourlyRate !== undefined || dto.pay !== undefined) && !grantAllowsCompanyWide(grant, Permission.PAYROLL_MANAGE)) {
    throw new RateWithoutPayrollException();
  }
}

/** The file's pay is shown with `payroll:read` on the whole company only (docs/21). */
const seesPay = (grant: IAccessGrant): boolean => grantAllowsCompanyWide(grant, Permission.PAYROLL_READ);

@ApiTags('Workers')
@ApiBearerAuth()
@Controller('workers')
export class WorkerController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @RequirePermissions(Permission.WORKER_READ)
  @ApiOperation({
    summary: 'List the workers of the organization',
    description: 'Alphabetical by default — a payroll is read by name, not by arrival date.',
  })
  @ApiResponse({ status: 200, type: PaginatedWorkerResponseDto })
  async findAll(@CurrentUser('grant') grant: IAccessGrant, @Query() dto: GetWorkersDto): Promise<PaginatedWorkerResponseDto> {
    const result = await this.queryBus.execute<GetWorkersQuery, SearchResult<Worker>>(
      new GetWorkersQuery({
        page: dto.page,
        limit: dto.limit,
        paginated: dto.paginated,
        sort: dto.sortField ? { field: dto.sortField, order: dto.sortOrder ?? 'asc' } : undefined,
        filters: { search: dto.search, active: dto.active },
      }),
    );

    return {
      items: result.items.map((worker) => WorkerResponseDto.fromDomain(worker, seesPay(grant))),
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  @Get(':id')
  @RequirePermissions(Permission.WORKER_READ)
  @ApiOperation({ summary: 'Get one worker' })
  @ApiResponse({ status: 200, type: WorkerResponseDto })
  async findOne(@CurrentUser('grant') grant: IAccessGrant, @Param('id', UuidPipe) id: string): Promise<WorkerResponseDto> {
    const worker = await this.queryBus.execute<GetWorkerByIdQuery, Worker>(
      new GetWorkerByIdQuery(id),
    );
    return WorkerResponseDto.fromDomain(worker, seesPay(grant));
  }

  @Post()
  @RunOnce()
  @RequirePermissions(Permission.WORKER_MANAGE)
  @ApiOperation({
    summary: 'Add somebody to the payroll',
    description:
      'Creates an HR record and nothing else — no email, no password, no access. Giving this ' +
      'person an account is a separate act: `POST /users` with their `workerId`.',
  })
  @ApiResponse({ status: 201, type: WorkerResponseDto })
  async create(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Body() dto: CreateWorkerDto,
  ): Promise<WorkerResponseDto> {
    assertMaySetRate(grant, dto);
    const worker = await this.commandBus.execute<CreateWorkerCommand, Worker>(
      new CreateWorkerCommand(organizationId, dto, userId),
    );
    return WorkerResponseDto.fromDomain(worker, seesPay(grant));
  }

  @Patch(':id')
  @RequirePermissions(Permission.WORKER_MANAGE)
  @ApiOperation({
    summary: 'Rename, re-rate or deactivate a worker',
    description:
      'A new hourly rate applies from today and is written in the worker’s rate history; ' +
      'each past day keeps the rate frozen on it, so a raise does not rewrite a closed month.',
  })
  @ApiResponse({ status: 200, type: WorkerResponseDto })
  @ApiResponse({ status: 404, description: 'Unknown worker, or another tenant’s' })
  async update(
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
    @Body() dto: UpdateWorkerDto,
  ): Promise<WorkerResponseDto> {
    assertMaySetRate(grant, dto);
    const worker = await this.commandBus.execute<UpdateWorkerCommand, Worker>(
      new UpdateWorkerCommand(id, dto, userId),
    );
    return WorkerResponseDto.fromDomain(worker, seesPay(grant));
  }

  @Get(':id/rate-history')
  @RequirePermissions(Permission.PAYROLL_READ)
  @ApiOperation({
    summary: 'The history of a worker’s rates — their file, worksites and tasks, latest first',
    description:
      'Rates are the pay, and this history spans every worksite: `payroll:read`, never the budget.',
  })
  @ApiResponse({ status: 403, description: 'Without `payroll:read`, whatever budget is held' })
  @ApiResponse({ status: 404, description: 'Unknown worker, or another tenant’s' })
  async rateHistory(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
  ): Promise<IRateChange[]> {
    // A list access never carries it (COMPANY_PRIVILEGES): a second barrier all the same.
    if (!grantAllowsCompanyWide(grant, Permission.PAYROLL_READ)) {
      throw new ForbiddenException(`Requires ${Permission.PAYROLL_READ}`);
    }
    const history = await this.queryBus.execute<GetWorkerRateHistoryQuery, IRateChange[]>(
      new GetWorkerRateHistoryQuery(id),
    );
    // A worksite the caller does not see is named by its id only, as for a
    // machine's bookings: the rate stays, its place does not.
    return history.map((line) =>
      line.worksiteId === null || grantAllows(grant, Permission.WORKSITE_READ, line.worksiteId)
        ? line
        : { ...line, worksiteName: null, taskLabel: null },
    );
  }

  @Delete(':id')
  @RequirePermissions(Permission.WORKER_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a worker',
    description:
      'Never a real row deletion: `timesheets.worker_id` cascades, so an actual `DELETE` would ' +
      'erase the hours with it, silently rewriting the cost of past worksites. `deletedAt` is ' +
      'set instead — the row survives, but stops appearing in any list or lookup from this API, ' +
      'exactly as if it were gone.',
  })
  @ApiResponse({ status: 204, description: 'Deleted' })
  @ApiResponse({ status: 404, description: 'Unknown worker, or another tenant’s' })
  async remove(@Param('id', UuidPipe) id: string): Promise<void> {
    await this.commandBus.execute(new DeleteWorkerCommand(id));
  }
}
