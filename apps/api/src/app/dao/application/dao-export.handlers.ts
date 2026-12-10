import { Inject } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { grantAllowsCompanyWide, Permission, type IDaoProposal } from '@chantia/shared';
import { ResourceNotFoundException } from '@shared/domain/exceptions/not-found.exception';
import { DaoExportNotReadyException } from '../domain/dao-export.exceptions';
import { DAO_IMPORT_PORT, type DaoImportPort } from '../domain/dao-import.port';
import { bordereauCsv, daoResume } from './dao-export';
import { authorFilter, type DaoCaller } from './dao-import.handlers';

export type DaoExportFormat = 'bordereau.csv' | 'resume.json';

export class ExportDaoImportQuery {
  constructor(
    readonly caller: DaoCaller,
    readonly id: string,
    readonly format: DaoExportFormat,
  ) {}
}

export interface DaoExport {
  contentType: string;
  fileName: string;
  body: string;
}

/**
 * A draft's exports (docs/29): what was read, never an original. Reached as
 * the draft is read — another's, another company's: 404 — and only once read
 * to its end, validated or not: else 409. Prices and amounts with
 * `budget:read` on every worksite only.
 */
@QueryHandler(ExportDaoImportQuery)
export class ExportDaoImportHandler implements IQueryHandler<ExportDaoImportQuery> {
  constructor(@Inject(DAO_IMPORT_PORT) private readonly drafts: DaoImportPort) {}

  async execute({ caller, id, format }: ExportDaoImportQuery): Promise<DaoExport> {
    const record = await this.drafts.find(id, authorFilter(caller));
    if (!record) {
      throw new ResourceNotFoundException('DaoImport', id);
    }
    const proposal = record.status === 'ready' ? (record.proposal as IDaoProposal | null) : null;
    if (!proposal) {
      throw new DaoExportNotReadyException();
    }
    const withPrices = grantAllowsCompanyWide(caller.grant, Permission.BUDGET_READ);
    return format === 'bordereau.csv'
      ? { contentType: 'text/csv; charset=utf-8', fileName: `bordereau-${record.id}.csv`, body: bordereauCsv(proposal, withPrices) }
      : { contentType: 'application/json; charset=utf-8', fileName: `resume-${record.id}.json`, body: JSON.stringify(daoResume(record, proposal, withPrices, new Date())) };
  }
}
