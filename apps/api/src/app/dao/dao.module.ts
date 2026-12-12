import { ExportDaoImportHandler } from './application/dao-export.handlers';
import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { ContractModule } from '../contract/contract.module';
import { DeleteDaoImportHandler, GetDaoImportHandler, ListDaoImportsHandler, ReadDaoImportAgainHandler, UploadDaoImportHandler } from './application/dao-import.handlers';
import { PutDaoProposalHandler } from './application/dao-proposal.handlers';
import { ValidateDaoImportHandler } from './application/dao-validation.handlers';
import { DaoReadingService } from './application/dao-reading.service';
import { DaoUploadPurge } from './application/dao-upload-purge.service';
import { DaoUploadGate } from './application/dao-upload.gate';
import { DAO_IMPORT_PORT, DAO_IMPORT_QUEUE } from './domain/dao-import.port';
import { DAO_READER } from './domain/dao-reader.port';
import { PrismaDaoImportQueue } from './infrastructure/dao-import.queue';
import { DaoImportRepository } from './infrastructure/dao-import.repository';
import { UnavailableDaoReader } from './infrastructure/unavailable-dao-reader';
import { ProcessPdfTextReader } from './infrastructure/process-pdf-text-reader';
import { PDF_TEXT_READER } from './domain/pdf-text.port';
import { OFFICE_ARCHIVE_READER } from './domain/office-archive.port';
import { ProcessOfficeArchiveReader } from './infrastructure/process-office-archive-reader';
import { DaoImportController } from './presentation/dao-import.controller';

/**
 * A worksite made from a tender file (docs/28 step 6, docs/29): the draft,
 * its files, its reading in the background, then its validation. Files and
 * their bytes' store come from the global files module; the .xlsx reader
 * from the contract's.
 */
@Module({
  imports: [CqrsModule, ContractModule],
  controllers: [DaoImportController],
  providers: [
    UploadDaoImportHandler,
    ListDaoImportsHandler,
    GetDaoImportHandler,
    ExportDaoImportHandler,
    ReadDaoImportAgainHandler,
    DeleteDaoImportHandler,
    PutDaoProposalHandler,
    ValidateDaoImportHandler,
    DaoReadingService,
    DaoUploadPurge,
    { provide: DaoUploadGate, useFactory: () => new DaoUploadGate() },
    { provide: DAO_IMPORT_PORT, useClass: DaoImportRepository },
    { provide: DAO_IMPORT_QUEUE, useClass: PrismaDaoImportQueue },
    // No key yet (PO, 2026-12-09): a PDF alone is not read.
    { provide: DAO_READER, useClass: UnavailableDaoReader },
    { provide: PDF_TEXT_READER, useFactory: () => new ProcessPdfTextReader() },
    { provide: OFFICE_ARCHIVE_READER, useFactory: () => new ProcessOfficeArchiveReader() },
  ],
})
export class DaoModule {}
