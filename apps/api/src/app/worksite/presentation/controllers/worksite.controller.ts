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
import {
  grantAllows,
  IAccessGrant,
  IWorksiteCosts,
  Permission,
  worksitesAllowed,
} from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteParam } from '@shared/auth';
import { SearchResult } from '@shared/domain/search.types';
import { CreateWorksiteCommand } from '../../application/commands/create-worksite.command';
import { DeleteWorksiteCommand } from '../../application/commands/delete-worksite.command';
import { UpdateWorksiteCommand } from '../../application/commands/update-worksite.command';
import { GetWorksiteByIdQuery } from '../../application/queries/get-worksite-by-id.query';
import { GetWorksiteCostsQuery } from '../../application/queries/get-worksite-costs.query';
import { GetWorksitesQuery } from '../../application/queries/get-worksites.query';
import { Worksite } from '../../domain/entities/worksite.entity';
import { CreateWorksiteDto } from '../dto/create-worksite.dto';
import { BUDGET_SORT_FIELDS, GetWorksitesDto } from '../dto/get-worksites.dto';
import { PaginatedWorksiteResponseDto } from '../dto/paginated-worksite-response.dto';
import { UpdateWorksiteDto } from '../dto/update-worksite.dto';
import { WorksiteCostsResponseDto } from '../dto/worksite-costs-response.dto';
import { WorksiteResponseDto } from '../dto/worksite-response.dto';
import { UuidPipe } from '@shared/validation/uuid';

/**
 * Reads carry no tenant parameter: the Prisma layer scopes them to the caller's
 * organization from the verified token (see docs/09-multi-tenant.md). Only the
 * write below names it, because the aggregate itself has to hold one.
 */
@ApiTags('Worksites')
@ApiBearerAuth()
@Controller('worksites')
export class WorksiteController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'List worksites for the organization' })
  @ApiResponse({ status: 200, type: PaginatedWorksiteResponseDto })
  async findAll(
    @CurrentUser('grant') grant: IAccessGrant,
    @Query() dto: GetWorksitesDto,
  ): Promise<PaginatedWorksiteResponseDto> {
    // On a list, money shows to whoever reads budgets on every worksite listed:
    // a budget held on one worksite does not open the others'.
    const visible = worksitesAllowed(grant, Permission.WORKSITE_READ);
    const budgets = worksitesAllowed(grant, Permission.BUDGET_READ);
    const includeBudget =
      budgets === 'all' || (visible !== 'all' && visible.every((id) => budgets.includes(id)));

    // Sorting is a read of its own: ordering by budget discloses the ranking
    // without ever printing a figure. Refused rather than silently ignored, so a
    // caller learns the rule instead of getting a list in a puzzling order.
    if (!includeBudget && dto.sortField && BUDGET_SORT_FIELDS.includes(dto.sortField)) {
      throw new ForbiddenException(`Sorting by ${dto.sortField} requires ${Permission.BUDGET_READ}`);
    }

    const result = await this.queryBus.execute<GetWorksitesQuery, SearchResult<Worksite>>(
      new GetWorksitesQuery({
        page: dto.page,
        limit: dto.limit,
        paginated: dto.paginated,
        sort: dto.sortField ? { field: dto.sortField, order: dto.sortOrder ?? 'asc' } : undefined,
        filters: { search: dto.search, status: dto.status },
      }, visible),
    );

    return {
      items: result.items.map((w) => WorksiteResponseDto.fromDomain(w, { includeBudget })),
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  /**
   * Whether this caller may see money on a worksite.
   *
   * `budget:read` is split from `worksite:read` on purpose: a foreman needs the
   * site without its margin. Hiding the column in the interface was never enough
   * — the figure still travelled in the payload, and reading it took opening the
   * network tab. This is where it is actually withheld.
   */
  private mayReadBudget(grant: IAccessGrant, worksiteId?: string): boolean {
    return grantAllows(grant, Permission.BUDGET_READ, worksiteId);
  }

  @Post()
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @ApiOperation({ summary: 'Create a worksite' })
  @ApiResponse({ status: 403, description: 'worksite:manage on a list of worksites, not on every one' })
  @ApiResponse({ status: 201, type: WorksiteResponseDto })
  async create(
    // The one place the tenant is still named: `Worksite` carries an
    // `organizationId`, so the aggregate cannot be built without it. The
    // extension overwrites it with the token's value regardless, so a wrong
    // value here cannot plant a row in someone else's organization.
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Body() dto: CreateWorksiteDto,
  ): Promise<WorksiteResponseDto> {
    // A new worksite is the company's, not one worksite's: whoever creates one
    // manages every worksite — not somebody whose access names a list.
    if (worksitesAllowed(grant, Permission.WORKSITE_MANAGE) !== 'all') {
      throw new ForbiddenException('Creating a worksite takes managing every worksite');
    }
    const worksite = await this.commandBus.execute<CreateWorksiteCommand, Worksite>(
      new CreateWorksiteCommand(organizationId, dto),
    );
    // Everyone holding `worksite:manage` today also holds `budget:read`, so this
    // never actually withholds anything. It is here so that re-balancing
    // a profile later cannot quietly turn the creation response into
    // the one endpoint that still leaks a budget.
    return WorksiteResponseDto.fromDomain(worksite, {
      includeBudget: this.mayReadBudget(grant),
    });
  }

  @Get(':id')
  @WorksiteParam('id')
  @RequirePermissions(Permission.WORKSITE_READ)
  @ApiOperation({ summary: 'Get a worksite by id' })
  @ApiResponse({ status: 200, type: WorksiteResponseDto })
  async findOne(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
  ): Promise<WorksiteResponseDto> {
    const worksite = await this.queryBus.execute<GetWorksiteByIdQuery, Worksite>(
      new GetWorksiteByIdQuery(id),
    );
    return WorksiteResponseDto.fromDomain(worksite, {
      includeBudget: this.mayReadBudget(grant, id),
    });
  }

  @Patch(':id')
  @WorksiteParam('id')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @ApiOperation({
    summary: 'Change a worksite',
    description:
      'Partial: absent fields are left alone, `null` clears a nullable one. Closing a site is ' +
      'a status (`completed`, `suspended`), not a deletion.',
  })
  @ApiResponse({ status: 200, type: WorksiteResponseDto })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  @ApiResponse({ status: 409, description: 'Another current worksite already uses this code' })
  async update(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
    @Body() dto: UpdateWorksiteDto,
  ): Promise<WorksiteResponseDto> {
    const worksite = await this.commandBus.execute<UpdateWorksiteCommand, Worksite>(
      new UpdateWorksiteCommand(id, dto),
    );
    // Same reasoning as `create`: a no-op today, a guard against tomorrow's
    // profiles.
    return WorksiteResponseDto.fromDomain(worksite, {
      includeBudget: this.mayReadBudget(grant, id),
    });
  }

  @Delete(':id')
  @WorksiteParam('id')
  @RequirePermissions(Permission.WORKSITE_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a worksite',
    description:
      'Never a real row deletion: timesheets and expenses cascade from the worksite, so an ' +
      'actual `DELETE` would erase hours somebody was paid for. `deletedAt` is set instead — ' +
      'the worksite stops appearing in any list or lookup, and its code becomes free again.',
  })
  @ApiResponse({ status: 204, description: 'Deleted' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  async remove(@Param('id', UuidPipe) id: string): Promise<void> {
    await this.commandBus.execute(new DeleteWorksiteCommand(id));
  }

  @Get(':id/costs')
  @WorksiteParam('id')
  @RequirePermissions(Permission.WORKSITE_READ, Permission.BUDGET_READ)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Compute budget vs actual cost for a worksite' })
  @ApiResponse({ status: 200, type: WorksiteCostsResponseDto })
  async costs(@Param('id', UuidPipe) id: string): Promise<WorksiteCostsResponseDto> {
    const costs = await this.queryBus.execute<GetWorksiteCostsQuery, IWorksiteCosts>(
      new GetWorksiteCostsQuery(id),
    );
    return WorksiteCostsResponseDto.fromDomain(costs);
  }
}
