import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import {
  CancelPurchaseOrderHandler,
  GetPurchaseOrderHandler,
  GetPurchaseOrdersHandler,
  IssuePurchaseOrderHandler,
} from './application/purchase-order.handlers';
import { PURCHASE_ORDER_PORT } from './domain/purchase-order.port';
import { PurchaseOrderRepository } from './infrastructure/purchase-order.repository';
import { PurchaseOrderController } from './presentation/purchase-order.controller';

@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [PurchaseOrderController],
  providers: [
    IssuePurchaseOrderHandler,
    CancelPurchaseOrderHandler,
    GetPurchaseOrdersHandler,
    GetPurchaseOrderHandler,
    { provide: PURCHASE_ORDER_PORT, useClass: PurchaseOrderRepository },
  ],
})
export class PurchaseModule {}
