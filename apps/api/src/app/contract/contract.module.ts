import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { PrismaModule } from '@shared/prisma/prisma.module';
import {
  CorrectQuantityHandler,
  CreateContractItemHandler,
  DeleteContractItemHandler,
  GetContractItemsHandler,
  GetContractSectionsHandler,
  GetLinearViewHandler,
  GetQuantitiesHandler,
  GetQuantityCorrectionsHandler,
  GetTaskContractItemsHandler,
  RecordQuantityHandler,
  SetTaskContractItemsHandler,
  SetTaskOwnMeasureHandler,
  UpdateContractItemHandler,
} from './application/contract.handlers';
import { ImportContractItemsHandler, PreviewContractImportHandler } from './application/contract-import.handlers';
import { CONTRACT_PORT } from './domain/contract.port';
import { SHEET_READER } from './domain/sheet-reader.port';
import { ContractRepository } from './infrastructure/contract.repository';
import { XlsxSheetReader } from './infrastructure/xlsx-sheet-reader';
import { ContractImportController } from './presentation/contract-import.controller';
import { ContractImportGate } from './application/contract-import.gate';
import { ContractController } from './presentation/contract.controller';
import {
  GetWorksiteContractAmountsHandler,
  GetWorksiteContractHandler,
  PutWorksiteContractAmountsHandler,
  PutWorksiteContractHandler,
} from './application/worksite-contract.handlers';
import { WORKSITE_CONTRACT_PORT } from './domain/worksite-contract.port';
import { WorksiteContractRepository } from './infrastructure/worksite-contract.repository';
import { WorksiteContractController } from './presentation/worksite-contract.controller';

@Module({
  imports: [CqrsModule, PrismaModule],
  controllers: [ContractController, ContractImportController, WorksiteContractController],
  providers: [
    GetContractItemsHandler,
    GetContractSectionsHandler,
    CreateContractItemHandler,
    UpdateContractItemHandler,
    DeleteContractItemHandler,
    GetTaskContractItemsHandler,
    SetTaskContractItemsHandler,
  SetTaskOwnMeasureHandler,
    RecordQuantityHandler,
    GetLinearViewHandler,
    GetQuantitiesHandler,
    PreviewContractImportHandler,
    ImportContractItemsHandler,
    CorrectQuantityHandler,
    GetQuantityCorrectionsHandler,
    GetWorksiteContractHandler,
    PutWorksiteContractHandler,
    GetWorksiteContractAmountsHandler,
    PutWorksiteContractAmountsHandler,
    { provide: CONTRACT_PORT, useClass: ContractRepository },
    { provide: WORKSITE_CONTRACT_PORT, useClass: WorksiteContractRepository },
    { provide: SHEET_READER, useClass: XlsxSheetReader },
    { provide: ContractImportGate, useFactory: () => new ContractImportGate() },
  ],
  // A tender file's .xlsx is read by the import's own reader, one at a time with the imports (docs/29).
  exports: [SHEET_READER, ContractImportGate],
})
export class ContractModule {}
