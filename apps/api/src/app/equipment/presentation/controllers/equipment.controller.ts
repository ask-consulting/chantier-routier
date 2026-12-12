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
import { AcquisitionMethod, grantAllowsCompanyWide, IAccessGrant, Permission, siteToday } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { RunOnce } from '@shared/resend';
import { SearchResult } from '@shared/domain/search.types';
import { CreateEquipmentCommand } from '../../application/commands/create-equipment.command';
import { DeleteEquipmentCommand } from '../../application/commands/delete-equipment.command';
import { UpdateEquipmentCommand } from '../../application/commands/update-equipment.command';
import { GetEquipmentByIdQuery } from '../../application/queries/get-equipment-by-id.query';
import { GetEquipmentListQuery } from '../../application/queries/get-equipment-list.query';
import { Equipment } from '../../domain/entities/equipment.entity';
import { CreateEquipmentDto } from '../dto/create-equipment.dto';
import { EquipmentResponseDto } from '../dto/equipment-response.dto';
import { GetEquipmentListDto } from '../dto/get-equipment-list.dto';
import { PaginatedEquipmentResponseDto } from '../dto/paginated-equipment-response.dto';
import { UpdateEquipmentDto } from '../dto/update-equipment.dto';
import { UuidPipe } from '@shared/validation/uuid';

/** Today, as the day the computed figures are for. */
function today(): string {
  return siteToday(new Date());
}

/**
 * What a machine cost, and costs: the company's money. The way it was acquired
 * too — changing it clears the prices that no longer fit.
 */
const MONEY_FIELDS = [
  'acquisitionMethod',
  'purchasePrice',
  'residualValue',
  'usefulLifeMonths',
  'monthlyPayment',
  'buyoutValue',
  'dailyRate',
] as const;

/**
 * Writing a machine's money takes `budget:manage` on every worksite, as
 * reading it takes `budget:read` there: a machine is the company's.
 */
function assertMaySetMoney(grant: IAccessGrant, dto: Partial<Record<(typeof MONEY_FIELDS)[number], unknown>>): void {
  const setsMoney = MONEY_FIELDS.some((field) => dto[field] !== undefined);
  if (setsMoney && !grantAllowsCompanyWide(grant, Permission.BUDGET_MANAGE)) {
    throw new ForbiddenException(`Setting a machine's prices requires ${Permission.BUDGET_MANAGE} on every worksite`);
  }
}

/**
 * The fleet — every machine the organization owns, leases or hires, each
 * typed from the fixed catalog in `@chantia/shared`.
 *
 * Money — prices, payments, today's cost — is withheld from a caller without
 * `budget:read`, the same rule as a worksite's budget: a foreman sees which
 * machines exist, not what they cost.
 */
@ApiTags('Equipment')
@ApiBearerAuth()
@Controller('equipment')
export class EquipmentController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  /**
   * A machine is the company's, not one worksite's: its price, payments and
   * daily cost are read with `budget:read` on every worksite.
   */
  private mayReadMoney(grant: IAccessGrant): boolean {
    return grantAllowsCompanyWide(grant, Permission.BUDGET_READ);
  }

  @Get()
  @RequirePermissions(Permission.EQUIPMENT_READ)
  @ApiOperation({ summary: 'List the fleet', description: 'By designation.' })
  @ApiResponse({ status: 200, type: PaginatedEquipmentResponseDto })
  async findAll(
    @CurrentUser('grant') grant: IAccessGrant,
    @Query() dto: GetEquipmentListDto,
  ): Promise<PaginatedEquipmentResponseDto> {
    const result = await this.queryBus.execute<GetEquipmentListQuery, SearchResult<Equipment>>(
      new GetEquipmentListQuery({
        page: dto.page,
        limit: dto.limit,
        paginated: dto.paginated,
        sort: dto.sortField ? { field: dto.sortField, order: dto.sortOrder ?? 'asc' } : undefined,
        filters: {
          search: dto.search,
          status: dto.status,
          acquisitionMethod: dto.acquisitionMethod,
          // A category is not a column of the machine: filtered through its type.
          type: dto.category ? { categoryId: dto.category } : undefined,
        },
      }),
    );

    const options = { includeMoney: this.mayReadMoney(grant), today: today() };
    return {
      items: result.items.map((equipment) => EquipmentResponseDto.fromDomain(equipment, options)),
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  @Get(':id')
  @RequirePermissions(Permission.EQUIPMENT_READ)
  @ApiOperation({ summary: 'Get one machine' })
  @ApiResponse({ status: 200, type: EquipmentResponseDto })
  async findOne(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
  ): Promise<EquipmentResponseDto> {
    const equipment = await this.queryBus.execute<GetEquipmentByIdQuery, Equipment>(
      new GetEquipmentByIdQuery(id),
    );
    return EquipmentResponseDto.fromDomain(equipment, {
      includeMoney: this.mayReadMoney(grant),
      today: today(),
    });
  }

  @Post()
  @RunOnce()
  @RequirePermissions(Permission.EQUIPMENT_MANAGE)
  @ApiOperation({
    summary: 'Add a machine to the fleet',
    description:
      'Its money — the acquisition method and the prices — only with budget:manage on every ' +
      'worksite. Without it, the machine is bought outright with its price to set.',
  })
  @ApiResponse({ status: 201, type: EquipmentResponseDto })
  @ApiResponse({ status: 400, description: 'Fields that do not fit the acquisition method' })
  @ApiResponse({ status: 403, description: 'Prices without `budget:manage` on every worksite' })
  @ApiResponse({ status: 409, description: 'Fleet number already used' })
  async create(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Body() dto: CreateEquipmentDto,
  ): Promise<EquipmentResponseDto> {
    assertMaySetMoney(grant, dto);
    // Recorded by somebody who sets no money: bought outright, price to set.
    const data = { ...dto, acquisitionMethod: dto.acquisitionMethod ?? AcquisitionMethod.CASH_PURCHASE };
    const equipment = await this.commandBus.execute<CreateEquipmentCommand, Equipment>(
      new CreateEquipmentCommand(organizationId, data),
    );
    return EquipmentResponseDto.fromDomain(equipment, {
      includeMoney: this.mayReadMoney(grant),
      today: today(),
    });
  }

  @Patch(':id')
  @RequirePermissions(Permission.EQUIPMENT_MANAGE)
  @ApiOperation({
    summary: 'Change a machine',
    description:
      'Partial; the rules are checked on the merged result. Selling or scrapping a machine ' +
      'is `status: retired` with a `disposalDate`, not a deletion.',
  })
  @ApiResponse({ status: 200, type: EquipmentResponseDto })
  @ApiResponse({ status: 403, description: 'Prices without `budget:manage` on every worksite' })
  @ApiResponse({ status: 404, description: 'Unknown machine, or another tenant’s' })
  async update(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
    @Body() dto: UpdateEquipmentDto,
  ): Promise<EquipmentResponseDto> {
    assertMaySetMoney(grant, dto);
    const equipment = await this.commandBus.execute<UpdateEquipmentCommand, Equipment>(
      new UpdateEquipmentCommand(id, dto, grantAllowsCompanyWide(grant, Permission.BUDGET_MANAGE)),
    );
    return EquipmentResponseDto.fromDomain(equipment, {
      includeMoney: this.mayReadMoney(grant),
      today: today(),
    });
  }

  @Delete(':id')
  @RequirePermissions(Permission.EQUIPMENT_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete a machine recorded by mistake',
    description: 'Never a real row deletion — `deletedAt` is set. A machine sold is retired instead.',
  })
  @ApiResponse({ status: 204, description: 'Deleted' })
  @ApiResponse({ status: 404, description: 'Unknown machine, or another tenant’s' })
  async remove(@Param('id', UuidPipe) id: string): Promise<void> {
    await this.commandBus.execute(new DeleteEquipmentCommand(id));
  }
}
