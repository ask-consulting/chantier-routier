import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { GetDaoImportHandler, ListDaoImportsHandler, UploadDaoImportHandler } from './application/dao-import.handlers';
import { DaoUploadGate } from './application/dao-upload.gate';
import { DAO_IMPORT_PORT } from './domain/dao-import.port';
import { DaoImportRepository } from './infrastructure/dao-import.repository';
import { DaoImportController } from './presentation/dao-import.controller';

/**
 * A worksite made from a tender file (docs/28 step 6, docs/29): the draft,
 * its files, its reading in the background, then its validation. Files and
 * their bytes' store come from the global files module.
 */
@Module({
  imports: [CqrsModule],
  controllers: [DaoImportController],
  providers: [UploadDaoImportHandler, ListDaoImportsHandler, GetDaoImportHandler, { provide: DaoUploadGate, useFactory: () => new DaoUploadGate() }, { provide: DAO_IMPORT_PORT, useClass: DaoImportRepository }],
})
export class DaoModule {}
