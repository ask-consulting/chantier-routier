import { Body, Controller, Get, HttpStatus, Param, Post, Res } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply } from 'fastify';
import { grantAllows, IAccessGrant, IPurchaseOrder, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import {
  CancelPurchaseOrderCommand,
  GetPurchaseOrderQuery,
  GetPurchaseOrdersQuery,
  IssuedOrderResult,
  IssuePurchaseOrderCommand,
} from '../application/purchase-order.messages';
import { CancelPurchaseOrderDto, IssuePurchaseOrderDto } from './purchase-order.dto';
import { UuidPipe } from '@shared/validation/uuid';

const PRICES = 'Prices and totals are money: withheld from a caller without `budget:read` on the worksite.';

/** What a worksite orders from its suppliers. */
@ApiTags('Purchases')
@ApiBearerAuth()
@Controller()
export class PurchaseOrderController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('worksites/:worksiteId/purchase-orders')
  @RequirePermissions(Permission.PURCHASE_READ)
  @ApiOperation({ summary: 'The purchase orders of a worksite, newest first', description: PRICES })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  list(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
  ): Promise<IPurchaseOrder[]> {
    return this.queryBus.execute(
      new GetPurchaseOrdersQuery(worksiteId, grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Get('purchase-orders/:id')
  @WorksiteOf('purchaseOrder')
  @RequirePermissions(Permission.PURCHASE_READ)
  @ApiOperation({ summary: 'One purchase order, with its lines', description: PRICES })
  @ApiResponse({ status: 404, description: 'Unknown order, or another tenant’s' })
  findOne(
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
  ): Promise<IPurchaseOrder> {
    return this.queryBus.execute(
      new GetPurchaseOrderQuery(id, (worksiteId) => grantAllows(grant, Permission.BUDGET_READ, worksiteId)),
    );
  }

  @Post('worksites/:worksiteId/purchase-orders')
  @RequirePermissions(Permission.PURCHASE_ORDER)
  @ApiOperation({
    summary: 'Issue a purchase order',
    description: 'Numbered per company and year (BC-2026-0007). Unit, price and line totals are frozen.',
  })
  @ApiResponse({ status: 201, description: 'Issued' })
  @ApiResponse({ status: 200, description: 'Already issued under this `clientId`, by the caller, on this worksite, with the same content: that order' })
  @ApiResponse({ status: 409, description: 'The `clientId` was used for another order (clientIdTaken)' })
  @ApiResponse({ status: 400, description: 'No line, a bad quantity or price, an unknown supplier or material' })
  async issue(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Body() dto: IssuePurchaseOrderDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IPurchaseOrder> {
    const { order, replayed } = await this.commandBus.execute<IssuePurchaseOrderCommand, IssuedOrderResult>(
      new IssuePurchaseOrderCommand(
        organizationId,
        worksiteId,
        userId,
        dto,
        grantAllows(grant, Permission.BUDGET_READ, worksiteId),
      ),
    );
    if (replayed) {
      reply.status(HttpStatus.OK);
    }
    return order;
  }

  @Post('purchase-orders/:id/cancel')
  @WorksiteOf('purchaseOrder')
  @RequirePermissions(Permission.PURCHASE_ORDER)
  @ApiOperation({
    summary: 'Cancel a purchase order nothing was delivered for',
    description: 'Never deleted: it keeps its number. Partly delivered, it is closed instead.',
  })
  @ApiResponse({ status: 404, description: 'Unknown order, or another tenant’s' })
  @ApiResponse({ status: 409, description: 'No longer open (orderNotOpen), or partly delivered (orderDelivered)' })
  cancel(
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
    @Body() dto: CancelPurchaseOrderDto,
  ): Promise<IPurchaseOrder> {
    return this.commandBus.execute(
      new CancelPurchaseOrderCommand(id, userId, dto, (worksiteId) =>
        grantAllows(grant, Permission.BUDGET_READ, worksiteId),
      ),
    );
  }

  @Post('purchase-orders/:id/close')
  @WorksiteOf('purchaseOrder')
  @RequirePermissions(Permission.PURCHASE_ORDER)
  @ApiOperation({
    summary: 'Close a partly delivered purchase order',
    description: 'What came stays on record; the rest is no longer expected.',
  })
  @ApiResponse({ status: 404, description: 'Unknown order, or another tenant’s' })
  @ApiResponse({ status: 409, description: 'No longer open (orderNotOpen), or nothing delivered (orderNotDelivered)' })
  close(
    @CurrentUser('id') userId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) id: string,
    @Body() dto: CancelPurchaseOrderDto,
  ): Promise<IPurchaseOrder> {
    return this.commandBus.execute(
      new CancelPurchaseOrderCommand(
        id,
        userId,
        dto,
        (worksiteId) => grantAllows(grant, Permission.BUDGET_READ, worksiteId),
        'closed',
      ),
    );
  }
}
