import { Controller, HttpCode, HttpStatus, Param, Post, Query, Req } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyRequest } from 'fastify';
import {
  CONTRACT_IMPORT_LIMITS,
  grantAllows,
  IAccessGrant,
  IContractImportPreview,
  IContractImportResult,
  Permission,
} from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { ImportContractItemsCommand, PreviewContractImportQuery } from '../application/contract-import.handlers';
import { ContractImportFileException } from '../domain/contract-import.exceptions';
import { ContractImportOptionsDto } from './contract.dto';
import { ContractImportGate, isImportBusy } from '../application/contract-import.gate';

type MultipartRequest = FastifyRequest & {
  file?: (options: {
    limits: { fileSize: number; files: number; fields: number; parts: number };
  }) => Promise<{ filename: string; toBuffer: () => Promise<Buffer> } | undefined>;
};

/**
 * The one .xlsx of the request, in memory, under the import's own limits —
 * tighter than the files module's: 2 MB, one file, no field. Its name must end
 * in .xlsx; what it really is, the reader checks from its first bytes. It is
 * never stored, nor logged: dropped once read.
 */
export async function receiveXlsx(request: MultipartRequest): Promise<Uint8Array> {
  let part;
  try {
    part = await request.file?.({
      limits: { fileSize: CONTRACT_IMPORT_LIMITS.fileBytes, files: 1, fields: 0, parts: 1 },
    });
  } catch {
    // Not a multipart request, or a field where none is expected.
    throw new ContractImportFileException('noFile');
  }
  if (!part) {
    throw new ContractImportFileException('noFile');
  }
  // Read first, within its 2 MB, whatever its name: a request left with its
  // file unread would hang on the stream.
  let bytes: Buffer;
  try {
    bytes = await part.toBuffer();
  } catch (error) {
    const code = (error as { code?: string }).code ?? '';
    if (code === 'FST_REQ_FILE_TOO_LARGE') {
      throw new ContractImportFileException('fileTooLarge');
    }
    if (code.startsWith('FST_')) {
      throw new ContractImportFileException('noFile');
    }
    throw error;
  }
  if (!/\.xlsx$/i.test(part.filename ?? '')) {
    throw new ContractImportFileException('notXlsx');
  }
  return bytes;
}

/** A request turned away because another file was being read read nothing: it is not counted. */
const turnedAway =
  (takeBack: () => void) =>
  (error: unknown): never => {
    if (isImportBusy(error)) {
      takeBack();
    }
    throw error;
  };

const FILE_BODY = {
  schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
};

/** A worksite's schedule, from a spreadsheet: looked at first, then imported whole. */
@ApiTags('Contract')
@ApiBearerAuth()
@Controller()
export class ContractImportController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
    private readonly gate: ContractImportGate,
  ) {}

  @Post('worksites/:worksiteId/contract-items/import/preview')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.CONTRACT_MANAGE)
  @ApiConsumes('multipart/form-data')
  @ApiBody(FILE_BODY)
  @ApiOperation({
    summary: 'What importing an .xlsx would add — nothing is written',
    description:
      'The sheet asked for — else the one with the most item rows — under a header naming N°, désignation, ' +
      'unité and one quantity column or more (the one asked for, else the rightmost; prix unitaire optional), ' +
      'in French or Arabic. Prices are read only with `budget:read` on the worksite; without, none is ' +
      'returned, not even the file’s.',
  })
  @ApiResponse({ status: 200, description: 'The lines, and the problems on their rows' })
  @ApiResponse({
    status: 400,
    description: 'Not an .xlsx, or past a limit: 2 MB, 50 sheets, 2 000 rows a sheet, 20 columns, 500 characters a cell; or no such sheet, or quantity column',
  })
  @ApiResponse({ status: 429, description: 'Another file being read, or too many imports this minute' })
  async preview(
    @CurrentUser('id') accountId: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Query() options: ContractImportOptionsDto,
    @Req() request: MultipartRequest,
  ): Promise<IContractImportPreview> {
    const takeBack = this.gate.admit(accountId, organizationId);
    const bytes = await receiveXlsx(request);
    return this.queryBus
      .execute<PreviewContractImportQuery, IContractImportPreview>(
        new PreviewContractImportQuery(organizationId, worksiteId, bytes, grantAllows(grant, Permission.BUDGET_READ, worksiteId), {
          ...options,
        }),
      )
      .catch(turnedAway(takeBack));
  }

  @Post('worksites/:worksiteId/contract-items/import')
  @RequirePermissions(Permission.CONTRACT_MANAGE)
  @ApiConsumes('multipart/form-data')
  @ApiBody(FILE_BODY)
  @ApiOperation({
    summary: 'Add the items of an .xlsx after the last one — all of them, or none',
    description: 'Read and checked again; a single line in error, or a number taken meanwhile, and nothing is written.',
  })
  @ApiResponse({ status: 201, description: 'How many items and chapters were added' })
  @ApiResponse({ status: 400, description: 'The file refused, or its lines in error — `field` reads `<row>.<column>`' })
  @ApiResponse({ status: 429, description: 'Another file being read, or too many imports this minute' })
  async import(
    @CurrentUser('id') accountId: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Query() options: ContractImportOptionsDto,
    @Req() request: MultipartRequest,
  ): Promise<IContractImportResult> {
    const takeBack = this.gate.admit(accountId, organizationId);
    const bytes = await receiveXlsx(request);
    return this.commandBus
      .execute<ImportContractItemsCommand, IContractImportResult>(
        new ImportContractItemsCommand(organizationId, worksiteId, bytes, grantAllows(grant, Permission.BUDGET_READ, worksiteId), {
          ...options,
        }),
      )
      .catch(turnedAway(takeBack));
  }
}
