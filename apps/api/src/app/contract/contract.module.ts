import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import {
  CorrectQuantityHandler,
  CreateContractItemHandler,
  DeleteContractItemHandler,
  GetContractItemsHandler,
  GetQuantitiesHandler,
  GetQuantityCorrectionsHandler,
  GetTaskContractItemsHandler,
  RecordQuantityHandler,
  SetTaskContractItemsHandler,
  UpdateContractItemHandler,
} from './application/contract.handlers';
import { CONTRACT_PORT } from './domain/contract.port';
import { ContractRepository } from './infrastructure/contract.repository';
import { ContractController } from './presentation/contract.controller';

@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [ContractController],
  providers: [
    GetContractItemsHandler,
    CreateContractItemHandler,
    UpdateContractItemHandler,
    DeleteContractItemHandler,
    GetTaskContractItemsHandler,
    SetTaskContractItemsHandler,
    RecordQuantityHandler,
    GetQuantitiesHandler,
    CorrectQuantityHandler,
    GetQuantityCorrectionsHandler,
    { provide: CONTRACT_PORT, useClass: ContractRepository },
  ],
})
export class ContractModule {}
