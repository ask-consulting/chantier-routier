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
import { ImportContractItemsHandler, PreviewContractImportHandler } from './application/contract-import.handlers';
import { CONTRACT_PORT } from './domain/contract.port';
import { SHEET_READER } from './domain/sheet-reader.port';
import { ContractRepository } from './infrastructure/contract.repository';
import { XlsxSheetReader } from './infrastructure/xlsx-sheet-reader';
import { ContractImportController } from './presentation/contract-import.controller';
import { ContractImportGate } from './presentation/contract-import.gate';
import { ContractController } from './presentation/contract.controller';

@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [ContractController, ContractImportController],
  providers: [
    GetContractItemsHandler,
    CreateContractItemHandler,
    UpdateContractItemHandler,
    DeleteContractItemHandler,
    GetTaskContractItemsHandler,
    SetTaskContractItemsHandler,
    RecordQuantityHandler,
    GetQuantitiesHandler,
    PreviewContractImportHandler,
    ImportContractItemsHandler,
    CorrectQuantityHandler,
    GetQuantityCorrectionsHandler,
    { provide: CONTRACT_PORT, useClass: ContractRepository },
    { provide: SHEET_READER, useClass: XlsxSheetReader },
    { provide: ContractImportGate, useFactory: () => new ContractImportGate() },
  ],
})
export class ContractModule {}
