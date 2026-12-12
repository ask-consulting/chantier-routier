import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { RunOnce } from '@shared/resend';
import { SearchResult } from '@shared/domain/search.types';
import { CreateSupplierCommand, DeleteSupplierCommand, UpdateSupplierCommand } from '../../application/commands/supplier.commands';
import { GetSupplierByIdQuery, GetSuppliersQuery } from '../../application/queries/supplier.queries';
import { Supplier } from '../../domain/entities/supplier.entity';
import {
  CreateSupplierDto,
  GetSuppliersDto,
  PaginatedSupplierResponseDto,
  SupplierResponseDto,
  UpdateSupplierDto,
} from '../dto/supplier.dto';
import { UuidPipe } from '@shared/validation/uuid';

/**
 * Who the company buys its materials from. Company-wide, like clients: reads
 * carry no tenant, the Prisma layer scopes them (docs/09-multi-tenant.md).
 */
@ApiTags('Suppliers')
@ApiBearerAuth()
@Controller('suppliers')
export class SupplierController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @RequirePermissions(Permission.SUPPLIER_READ)
  @ApiOperation({ summary: 'List the suppliers of the organization', description: 'By name.' })
  @ApiResponse({ status: 200, type: PaginatedSupplierResponseDto })
  async findAll(@Query() dto: GetSuppliersDto): Promise<PaginatedSupplierResponseDto> {
    const result = await this.queryBus.execute<GetSuppliersQuery, SearchResult<Supplier>>(
      new GetSuppliersQuery({
        page: dto.page,
        limit: dto.limit,
        paginated: dto.paginated,
        sort: dto.sortField ? { field: dto.sortField, order: dto.sortOrder ?? 'asc' } : undefined,
        filters: { search: dto.search },
      }),
    );
    return { ...result, items: result.items.map((supplier) => SupplierResponseDto.fromDomain(supplier)) };
  }

  @Get(':id')
  @RequirePermissions(Permission.SUPPLIER_READ)
  @ApiOperation({ summary: 'Get one supplier' })
  @ApiResponse({ status: 200, type: SupplierResponseDto })
  async findOne(@Param('id', UuidPipe) id: string): Promise<SupplierResponseDto> {
    return SupplierResponseDto.fromDomain(
      await this.queryBus.execute<GetSupplierByIdQuery, Supplier>(new GetSupplierByIdQuery(id)),
    );
  }

  @Post()
  @RunOnce()
  @RequirePermissions(Permission.SUPPLIER_MANAGE)
  @ApiOperation({ summary: 'Create a supplier' })
  @ApiResponse({ status: 201, type: SupplierResponseDto })
  @ApiResponse({ status: 409, description: 'Another current supplier has this tax id' })
  async create(
    @CurrentUser('organizationId') organizationId: string,
    @Body() dto: CreateSupplierDto,
  ): Promise<SupplierResponseDto> {
    return SupplierResponseDto.fromDomain(
      await this.commandBus.execute<CreateSupplierCommand, Supplier>(new CreateSupplierCommand(organizationId, dto)),
    );
  }

  @Patch(':id')
  @RequirePermissions(Permission.SUPPLIER_MANAGE)
  @ApiOperation({ summary: 'Change a supplier', description: 'Partial: `null` clears a field.' })
  @ApiResponse({ status: 200, type: SupplierResponseDto })
  @ApiResponse({ status: 404, description: 'Unknown supplier, or another tenant’s' })
  @ApiResponse({ status: 409, description: 'Another current supplier has this tax id' })
  async update(@Param('id', UuidPipe) id: string, @Body() dto: UpdateSupplierDto): Promise<SupplierResponseDto> {
    return SupplierResponseDto.fromDomain(
      await this.commandBus.execute<UpdateSupplierCommand, Supplier>(new UpdateSupplierCommand(id, dto)),
    );
  }

  @Delete(':id')
  @RequirePermissions(Permission.SUPPLIER_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a supplier', description: 'Never a real row deletion — `deletedAt` is set.' })
  @ApiResponse({ status: 204, description: 'Deleted' })
  @ApiResponse({ status: 404, description: 'Unknown supplier, or another tenant’s' })
  async remove(@Param('id', UuidPipe) id: string): Promise<void> {
    await this.commandBus.execute(new DeleteSupplierCommand(id));
  }
}
