import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, Patch, Post, Query } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { grantAllows, grantAllowsCompanyWide, IAccessGrant, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { SearchResult } from '@shared/domain/search.types';
import { CreateEquipmentAssignmentCommand } from '../../application/commands/create-equipment-assignment.command';
import { DeleteEquipmentAssignmentCommand } from '../../application/commands/delete-equipment-assignment.command';
import { UpdateEquipmentAssignmentCommand } from '../../application/commands/update-equipment-assignment.command';
import { GetEquipmentAssignmentsQuery } from '../../application/queries/get-equipment-assignments.query';
import { EquipmentAssignment } from '../../domain/entities/equipment-assignment.entity';
import {
  CreateEquipmentAssignmentDto,
  EquipmentAssignmentResponseDto,
  GetEquipmentAssignmentsDto,
  PaginatedEquipmentAssignmentResponseDto,
  UpdateEquipmentAssignmentDto,
} from '../dto/equipment-assignment.dto';
import { UuidPipe } from '@shared/validation/uuid';

/**
 * Which machine is on which worksite, and when — the planning that puts a
 * machine's daily cost into a worksite's. One machine is never in two places
 * on the same day, nor on a day it is not the organization's to use.
 */
@ApiTags('Equipment')
@ApiBearerAuth()
@Controller('equipment-assignments')
export class EquipmentAssignmentController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  /**
   * An assignment's cost is its worksite's: `budget:read` on that worksite.
   * The machine's pricing is the company's: `budget:read` on every worksite.
   * A worksite the caller cannot see is named by its id only.
   */
  private shown(grant: IAccessGrant, assignment: EquipmentAssignment) {
    return {
      includeCost: grantAllows(grant, Permission.BUDGET_READ, assignment.worksiteId),
      includePricing: grantAllowsCompanyWide(grant, Permission.BUDGET_READ),
      namesWorksite: grantAllows(grant, Permission.WORKSITE_READ, assignment.worksiteId),
    };
  }

  private mayCorrectHistory(grant: IAccessGrant): boolean {
    return grantAllows(grant, Permission.EQUIPMENT_CORRECT_HISTORY);
  }

  @Get()
  @RequirePermissions(Permission.EQUIPMENT_READ)
  @ApiOperation({ summary: 'List assignments, by machine or by worksite — chronological' })
  @ApiResponse({ status: 200, type: PaginatedEquipmentAssignmentResponseDto })
  async findAll(
    @CurrentUser('grant') grant: IAccessGrant,
    @Query() dto: GetEquipmentAssignmentsDto,
  ): Promise<PaginatedEquipmentAssignmentResponseDto> {
    const result = await this.queryBus.execute<
      GetEquipmentAssignmentsQuery,
      SearchResult<EquipmentAssignment>
    >(
      new GetEquipmentAssignmentsQuery({
        page: dto.page,
        limit: dto.limit,
        filters: { equipmentId: dto.equipmentId, worksiteId: dto.worksiteId },
      }),
    );
    return {
      items: result.items.map((item) =>
        EquipmentAssignmentResponseDto.fromDomain(item, this.shown(grant, item)),
      ),
      total: result.total,
      page: result.page,
      limit: result.limit,
    };
  }

  @Post()
  @RequirePermissions(Permission.EQUIPMENT_MANAGE)
  @ApiOperation({ summary: 'Assign a machine to a worksite for a period' })
  @ApiResponse({ status: 201, type: EquipmentAssignmentResponseDto })
  @ApiResponse({ status: 400, description: 'Unknown machine or worksite, or days it is not available' })
  @ApiResponse({ status: 409, description: 'Already assigned elsewhere for part of the period' })
  async create(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Body() dto: CreateEquipmentAssignmentDto,
  ): Promise<EquipmentAssignmentResponseDto> {
    const assignment = await this.commandBus.execute<
      CreateEquipmentAssignmentCommand,
      EquipmentAssignment
    >(new CreateEquipmentAssignmentCommand(organizationId, dto));
    return EquipmentAssignmentResponseDto.fromDomain(assignment, this.shown(grant, assignment));
  }

  @Patch(':id')
  @RequirePermissions(Permission.EQUIPMENT_MANAGE)
  @ApiOperation({
    summary: 'Move an assignment — other dates, or another worksite',
    description:
      'Days before today are frozen: once started, an assignment keeps its worksite and its ' +
      'start, and may end no earlier than yesterday. Only `equipment:correct-history` (admin) ' +
      'may rewrite them.',
  })
  @ApiResponse({ status: 200, type: EquipmentAssignmentResponseDto })
  @ApiResponse({ status: 404, description: 'Unknown assignment, or another tenant’s' })
  @ApiResponse({ status: 409, description: 'Would rewrite days that already happened' })
  async update(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
    @Body() dto: UpdateEquipmentAssignmentDto,
  ): Promise<EquipmentAssignmentResponseDto> {
    const assignment = await this.commandBus.execute<
      UpdateEquipmentAssignmentCommand,
      EquipmentAssignment
    >(new UpdateEquipmentAssignmentCommand(id, dto, this.mayCorrectHistory(grant)));
    return EquipmentAssignmentResponseDto.fromDomain(assignment, this.shown(grant, assignment));
  }

  @Delete(':id')
  @RequirePermissions(Permission.EQUIPMENT_MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Cancel an assignment that has not started — its cost leaves the worksite’s',
    description:
      'One that started is refused (409): its past days are in the worksite’s cost. End it ' +
      'instead — its end moved to today. Only `equipment:correct-history` (admin) may delete it.',
  })
  @ApiResponse({ status: 204, description: 'Cancelled' })
  @ApiResponse({ status: 404, description: 'Unknown assignment, or another tenant’s' })
  @ApiResponse({ status: 409, description: 'Already started' })
  async remove(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
  ): Promise<void> {
    await this.commandBus.execute(
      new DeleteEquipmentAssignmentCommand(id, this.mayCorrectHistory(grant)),
    );
  }
}
