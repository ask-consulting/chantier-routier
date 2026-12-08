import { Inject } from '@nestjs/common';
import { CommandHandler, ICommandHandler, IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import type { IContractImportOptions, IContractImportPreview, IContractImportResult } from '@chantia/shared';
import { planWorkbookImport, sheetsWanted } from '../domain/contract-import';
import { ContractImportGate } from './contract-import.gate';
import { ContractImportRejectedException } from '../domain/contract-import.exceptions';
import { CONTRACT_PORT, ContractPort } from '../domain/contract.port';
import { SHEET_READER, SheetReader } from '../domain/sheet-reader.port';

/** What importing a file would do — read, checked, nothing written. */
export class PreviewContractImportQuery {
  constructor(
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly bytes: Uint8Array,
    /** The predicate a typed item's price answers to: `budget:read` on the worksite. */
    public readonly withPrices: boolean,
    /** The sheet and the quantity column chosen; left out, the API proposes. */
    public readonly options: IContractImportOptions = {},
  ) {}
}

/** The file's lines become items, all of them or none. */
export class ImportContractItemsCommand {
  constructor(
    public readonly organizationId: string,
    public readonly worksiteId: string,
    public readonly bytes: Uint8Array,
    public readonly withPrices: boolean,
    public readonly options: IContractImportOptions = {},
  ) {}
}

@QueryHandler(PreviewContractImportQuery)
export class PreviewContractImportHandler implements IQueryHandler<PreviewContractImportQuery> {
  constructor(
    @Inject(CONTRACT_PORT) private readonly contract: ContractPort,
    @Inject(SHEET_READER) private readonly sheets: SheetReader,
    private readonly gate: ContractImportGate,
  ) {}

  async execute({ organizationId, worksiteId, bytes, withPrices, options }: PreviewContractImportQuery): Promise<IContractImportPreview> {
    // Only the reading is one at a time: writing the items holds no one up.
    const sheets = await this.gate.alone(organizationId, () => this.sheets.read(bytes, sheetsWanted(options)));
    return planWorkbookImport(sheets, options, await this.contract.itemNumbers(worksiteId), withPrices, await this.contract.sectionLabels(worksiteId));
  }
}

@CommandHandler(ImportContractItemsCommand)
export class ImportContractItemsHandler implements ICommandHandler<ImportContractItemsCommand> {
  constructor(
    @Inject(CONTRACT_PORT) private readonly contract: ContractPort,
    @Inject(SHEET_READER) private readonly sheets: SheetReader,
    private readonly gate: ContractImportGate,
  ) {}

  /** Read and checked again: the file may not be the one previewed, and the schedule may have moved. */
  async execute({ organizationId, worksiteId, bytes, withPrices, options }: ImportContractItemsCommand): Promise<IContractImportResult> {
    // Only the reading is one at a time: writing the items holds no one up.
    const sheets = await this.gate.alone(organizationId, () => this.sheets.read(bytes, sheetsWanted(options)));
    const plan = planWorkbookImport(sheets, options, await this.contract.itemNumbers(worksiteId), withPrices, await this.contract.sectionLabels(worksiteId));
    if (plan.problems.length > 0) {
      throw new ContractImportRejectedException(plan.problems);
    }
    return this.contract.createItems(organizationId, worksiteId, plan.lines, plan.sections ?? []);
  }
}
