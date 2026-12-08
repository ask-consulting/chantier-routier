import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import {
  CancelPurchaseOrderHandler,
  GetPurchaseOrderHandler,
  GetPurchaseOrdersHandler,
  IssuePurchaseOrderHandler,
} from './application/purchase-order.handlers';
import { GetDeliveriesHandler, GetDeliveryNoteHandler, RecordDeliveryHandler } from './application/delivery.handlers';
import { DELIVERY_PORT } from './domain/delivery.port';
import { PURCHASE_ORDER_PORT } from './domain/purchase-order.port';
import { DeliveryRepository } from './infrastructure/delivery.repository';
import { DeliveryController } from './presentation/delivery.controller';
import { PurchaseOrderRepository } from './infrastructure/purchase-order.repository';
import { PurchaseOrderController } from './presentation/purchase-order.controller';

@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [PurchaseOrderController, DeliveryController],
  providers: [
    IssuePurchaseOrderHandler,
    CancelPurchaseOrderHandler,
    GetPurchaseOrdersHandler,
    GetPurchaseOrderHandler,
    RecordDeliveryHandler,
    GetDeliveriesHandler,
    GetDeliveryNoteHandler,
    { provide: PURCHASE_ORDER_PORT, useClass: PurchaseOrderRepository },
    { provide: DELIVERY_PORT, useClass: DeliveryRepository },
  ],
})
export class PurchaseModule {}
