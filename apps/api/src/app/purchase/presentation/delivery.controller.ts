import { Body, Controller, Get, HttpStatus, Param, Post, Query, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { IDelivery, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions, WorksiteOf } from '@shared/auth';
import type { RecordedDeliveryResult } from '../application/delivery.handlers';
import { GetDeliveriesQuery, GetDeliveryNoteQuery, RecordDeliveryCommand } from '../application/delivery.messages';
import { DeliveriesQueryDto, RecordDeliveryDto } from './delivery.dto';
import { UuidPipe } from '@shared/validation/uuid';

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
  @ApiOperation({
    summary: 'The deliveries of a worksite, latest first',
    description: 'With `purchaseOrderId`, that order’s only — an order of another worksite gives an empty list.',
  })
  @ApiResponse({ status: 400, description: '`purchaseOrderId` is not a UUID' })
  @ApiResponse({ status: 404, description: 'Unknown worksite, or another tenant’s' })
  list(@Param('worksiteId', UuidPipe) worksiteId: string, @Query() query: DeliveriesQueryDto): Promise<IDelivery[]> {
    return this.queryBus.execute(new GetDeliveriesQuery(worksiteId, query.purchaseOrderId));
  }

  @Get('deliveries/:id/note')
  @WorksiteOf('delivery')
  @RequirePermissions(Permission.PURCHASE_READ)
  @ApiOperation({
    summary: 'A short-lived link to the photo of the delivery note',
    description: 'The file itself is not readable through /files/:id: only through its delivery.',
  })
  @ApiResponse({ status: 404, description: 'Unknown delivery, another tenant’s, or no photo' })
  note(@Param('id', UuidPipe) id: string): Promise<{ url: string; expiresAt: string }> {
    return this.queryBus.execute(new GetDeliveryNoteQuery(id));
  }

  @Post('purchase-orders/:id/deliveries')
  @WorksiteOf('purchaseOrder')
  @RequirePermissions(Permission.DELIVERY_RECORD)
  @ApiOperation({
    summary: 'Record what arrived against an order',
    description: 'Only lines of that order, each once. More than ordered is accepted and shows on the order.',
  })
  @ApiResponse({ status: 201, description: 'Recorded' })
  @ApiResponse({ status: 200, description: 'Already recorded under this `clientId`, with the same content: that delivery' })
  @ApiResponse({ status: 400, description: 'No line, a line of another order, or a bad quantity' })
  @ApiResponse({ status: 404, description: 'Unknown order, or another tenant’s' })
  @ApiResponse({ status: 409, description: 'The order is cancelled, or the `clientId` was used for other content' })
  async record(
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('id') userId: string,
    @Param('id', UuidPipe) id: string,
    @Body() dto: RecordDeliveryDto,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<IDelivery> {
    const { delivery, replayed } = await this.commandBus.execute<RecordDeliveryCommand, RecordedDeliveryResult>(
      new RecordDeliveryCommand(organizationId, id, userId, dto),
    );
    if (replayed) {
      reply.status(HttpStatus.OK);
    }
    return delivery;
  }
}
