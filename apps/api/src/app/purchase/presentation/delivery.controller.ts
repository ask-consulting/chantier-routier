import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IDelivery, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import { GetDeliveriesQuery, GetDeliveryNoteQuery, RecordDeliveryCommand } from '../application/delivery.messages';
import { RecordDeliveryDto } from './delivery.dto';

/** What arrives on a worksite against its orders. Quantities only: no money here. */
@ApiTags('Purchases')
@ApiBearerAuth()
@Controller()
export class DeliveryController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get('worksites/:worksiteId/deliveries')
  @RequirePermissions(Permission.PURCHASE_READ)
  @ApiOperation({ summary: 'The deliveries of a worksite, latest first' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  list(@Param('worksiteId', ParseUUIDPipe) worksiteId: string): Promise<IDelivery[]> {
    return this.queryBus.execute(new GetDeliveriesQuery(worksiteId));
  }

  @Get('deliveries/:id/note')
  @WorksiteOf('delivery')
  @RequirePermissions(Permission.PURCHASE_READ)
  @ApiOperation({
    summary: 'A short-lived link to the photo of the delivery note',
    description: 'The file itself is not readable through /files/:id: only through its delivery.',
  })
  @ApiResponse({ status: 404, description: 'Unknown delivery, another tenant’s, or no photo' })
  note(@Param('id', ParseUUIDPipe) id: string): Promise<{ url: string; expiresAt: string }> {
    return this.queryBus.execute(new GetDeliveryNoteQuery(id));
  }

  @Post('purchase-orders/:id/deliveries')
  @WorksiteOf('purchaseOrder')
  @RequirePermissions(Permission.DELIVERY_RECORD)
  @ApiOperation({
    summary: 'Record what arrived against an order',
    description: 'Only lines of that order, each once. More than ordered is accepted and shows on the order.',
  })
  @ApiResponse({ status: 400, description: 'No line, a line of another order, or a bad quantity' })
  @ApiResponse({ status: 404, description: 'Unknown order, or another tenant’s' })
  @ApiResponse({ status: 409, description: 'The order is cancelled' })
  record(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordDeliveryDto,
  ): Promise<IDelivery> {
    return this.commandBus.execute(new RecordDeliveryCommand(organizationId, id, userId, dto));
  }
}
