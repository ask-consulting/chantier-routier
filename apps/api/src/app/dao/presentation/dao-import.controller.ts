import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req, Res } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { DAO_IMPORT_LIMITS, IAccessGrant, IDaoImport, IDaoImportSummary, IDaoImportValidated, Permission } from '@chantia/shared';
import { CurrentUser, RequirePermissions } from '@shared/auth';
import { UuidPipe } from '@shared/validation/uuid';
import { type DaoExport, type DaoExportFormat, ExportDaoImportQuery } from '../application/dao-export.handlers';
import { ArrivingFile, DaoCaller, DeleteDaoImportCommand, GetDaoImportQuery, ListDaoImportsQuery, ReadDaoImportAgainCommand, UploadDaoImportCommand } from '../application/dao-import.handlers';
import { DaoImportFileException } from '../domain/dao-import.exceptions';
import { PutDaoProposalCommand } from '../application/dao-proposal.handlers';
import { PutDaoProposalDto } from './dao-proposal.dto';
import { ValidateDaoImportCommand } from '../application/dao-validation.handlers';
import { ValidateDaoImportDto } from './dao-validation.dto';

type MultipartPart = { filename?: string; toBuffer: () => Promise<Buffer> };
export type DaoMultipartRequest = FastifyRequest & {
  files?: (options: { limits: { fileSize: number; files: number; fields: number; parts: number } }) => AsyncIterableIterator<MultipartPart>;
};

const MAX_FILES = DAO_IMPORT_LIMITS.documentFiles + DAO_IMPORT_LIMITS.xlsxFiles;

/** A multipart error said in the upload's own words: one file past the bytes, too many files, or a broken request. */
function refusalOf(error: unknown): unknown {
  const code = (error as { code?: string }).code ?? '';
  if (code === 'FST_REQ_FILE_TOO_LARGE') {
    return new DaoImportFileException('tooLarge');
  }
  // Parts are one more than files: past the files, the files' limit says it.
  if (code === 'FST_FILES_LIMIT' || code === 'FST_PARTS_LIMIT') {
    return new DaoImportFileException('tooManyFiles');
  }
  // A field where only files are expected: not a file the draft takes.
  if (code === 'FST_FIELDS_LIMIT') {
    return new DaoImportFileException('fileType');
  }
  // A broken multipart: nothing sent.
  return code.startsWith('FST_') ? new DaoImportFileException('noFile') : error;
}

/**
 * The files of the request, one at a time and each whole — refused while it
 * streams in past a PDF's bytes, never once it has filled the memory. Under
 * the upload's own limits, wider than the files module's: 6 files, no field.
 */
export async function* arrivingFiles(request: DaoMultipartRequest): AsyncGenerator<ArrivingFile> {
  if (!request.isMultipart?.() || !request.files) {
    throw new DaoImportFileException('noFile');
  }
  try {
    for await (const part of request.files({ limits: { fileSize: DAO_IMPORT_LIMITS.documentBytes, files: MAX_FILES, fields: 0, parts: MAX_FILES + 1 } })) {
      yield { name: part.filename ?? '', bytes: await part.toBuffer() };
    }
  } catch (error) {
    throw refusalOf(error);
  }
}

const FILES_BODY = {
  schema: { type: 'object', properties: { files: { type: 'array', items: { type: 'string', format: 'binary' } } } },
};

const callerOf = (id: string, organizationId: string, grant: IAccessGrant): DaoCaller => ({ id, organizationId, grant });

/** A tender file read into a draft (docs/29): sent, then read in the background. */
@ApiTags('Tender files')
@ApiBearerAuth()
@Controller('dao-imports')
export class DaoImportController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Post()
  @RequirePermissions(Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE)
  @ApiConsumes('multipart/form-data')
  @ApiBody(FILES_BODY)
  @ApiOperation({
    summary: 'Sends a tender file — 1 to 5 PDFs, at most one .xlsx — as a draft to read',
    description: 'Each file checked by its content. Needs contract:manage and worksite:manage on every worksite: once validated, the draft makes a worksite.',
  })
  @ApiResponse({ status: 201, description: 'The draft, `reading`' })
  @ApiResponse({ status: 400, description: 'No file, another type, too many files, or past the bytes: 22 MB a PDF, 2 MB the .xlsx, 60 MB in all' })
  @ApiResponse({ status: 403, description: 'Not on every worksite' })
  @ApiResponse({ status: 409, description: 'No room left: among the drafts of the company, `daoImport.errors.draftsFull`, or in its space, `form.errors.storageQuotaExceeded`' })
  @ApiResponse({ status: 429, description: 'Another upload of the company, or two in all, under way' })
  upload(
    @CurrentUser('id') id: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Req() request: DaoMultipartRequest,
  ): Promise<IDaoImport> {
    return this.commandBus.execute(new UploadDaoImportCommand(callerOf(id, organizationId, grant), arrivingFiles(request), {
        stop: () => request.raw.destroy(),
        // The socket's count, never a listener on the body: its bytes are the multipart reader's.
        received: () => request.raw.socket?.bytesRead ?? 0,
      }),
    );
  }

  @Get()
  @ApiOperation({ summary: 'The drafts one may see: one’s own, or all with contract:manage on every worksite — never their proposal' })
  list(
    @CurrentUser('id') id: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
  ): Promise<IDaoImportSummary[]> {
    return this.queryBus.execute(new ListDaoImportsQuery(callerOf(id, organizationId, grant)));
  }

  @Get(':id')
  @ApiOperation({ summary: 'One draft, its proposal once ready — the amounts under budget:read on every worksite' })
  @ApiResponse({ status: 404, description: 'Unknown, or out of reach' })
  get(
    @CurrentUser('id') id: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) draftId: string,
  ): Promise<IDaoImport> {
    return this.queryBus.execute(new GetDaoImportQuery(callerOf(id, organizationId, grant), draftId));
  }

  @Get(':id/exports/bordereau.csv')
  @ApiOperation({ summary: 'The schedule read, as a CSV a French spreadsheet opens — prices under budget:read on every worksite' })
  @ApiResponse({ status: 404, description: 'Unknown, or out of reach' })
  @ApiResponse({ status: 409, description: 'Not read to its end' })
  bordereau(
    @CurrentUser('id') id: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) draftId: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    return this.export(callerOf(id, organizationId, grant), draftId, 'bordereau.csv', reply);
  }

  @Get(':id/exports/resume.json')
  @ApiOperation({ summary: 'The sheet read, with its sources, counts and warnings — amounts under budget:read on every worksite' })
  @ApiResponse({ status: 404, description: 'Unknown, or out of reach' })
  @ApiResponse({ status: 409, description: 'Not read to its end' })
  resume(
    @CurrentUser('id') id: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) draftId: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    return this.export(callerOf(id, organizationId, grant), draftId, 'resume.json', reply);
  }

  /**
   * A file to save, never to show in the page, never kept by a cache. Its
   * name is made here, of the draft's id: were a name drawn from a tender's
   * file ever to go in `Content-Disposition`, it would need a safe ASCII
   * `filename` and the name itself in `filename*=UTF-8''…`.
   */
  private async export(caller: DaoCaller, draftId: string, format: DaoExportFormat, reply: FastifyReply): Promise<void> {
    const file: DaoExport = await this.queryBus.execute(new ExportDaoImportQuery(caller, draftId, format));
    await reply
      .header('Content-Type', file.contentType)
      .header('Content-Disposition', `attachment; filename="${file.fileName}"`)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'no-store')
      .send(file.body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE)
  @ApiOperation({ summary: 'A draft deleted for good, its files and its corrected proposal with it' })
  @ApiResponse({ status: 204, description: 'Deleted' })
  @ApiResponse({ status: 403, description: 'Not on every worksite' })
  @ApiResponse({ status: 404, description: 'Unknown, out of reach, or deleted already' })
  @ApiResponse({ status: 409, description: 'Being read: `daoImport.errors.notReady`; it made its worksite: `daoImport.errors.alreadyValidated`' })
  async remove(
    @CurrentUser('id') id: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) draftId: string,
  ): Promise<void> {
    await this.commandBus.execute(new DeleteDaoImportCommand(callerOf(id, organizationId, grant), draftId));
  }

  @Post(':id/read')
  @HttpCode(200)
  @RequirePermissions(Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE)
  @ApiOperation({ summary: '« Relire »: a failed draft read again, from its first attempt' })
  @ApiResponse({ status: 200, description: 'The draft, `reading`' })
  @ApiResponse({ status: 403, description: 'Not on every worksite' })
  @ApiResponse({ status: 404, description: 'Unknown, or out of reach' })
  @ApiResponse({ status: 409, description: 'Not `failed`: `daoImport.errors.notFailed`' })
  readAgain(
    @CurrentUser('id') id: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) draftId: string,
  ): Promise<IDaoImport> {
    return this.commandBus.execute(new ReadDaoImportAgainCommand(callerOf(id, organizationId, grant), draftId));
  }

  @Put(':id/proposal')
  @RequirePermissions(Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE)
  @ApiOperation({
    summary: 'Screen 2: the whole proposal corrected, at the version read',
    description: 'The same chapters and lines, each at its position. Without budget:read on every worksite, the amounts sent are ignored and those kept stay.',
  })
  @ApiResponse({ status: 200, description: 'The draft, its version raised' })
  @ApiResponse({ status: 400, description: 'A line added or taken out (`daoImport.errors.linesChanged`), or a value refused, named by its path' })
  @ApiResponse({ status: 403, description: 'Not on every worksite' })
  @ApiResponse({ status: 404, description: 'Unknown, or out of reach' })
  @ApiResponse({ status: 409, description: 'Validated, not ready, or changed meanwhile (`form.errors.stale`, field `version`)' })
  putProposal(
    @CurrentUser('id') id: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) draftId: string,
    @Body() dto: PutDaoProposalDto,
  ): Promise<IDaoImport> {
    return this.commandBus.execute(new PutDaoProposalCommand(callerOf(id, organizationId, grant), draftId, dto));
  }

  @Post(':id/validate')
  @HttpCode(200)
  @RequirePermissions(Permission.CONTRACT_MANAGE, Permission.WORKSITE_MANAGE)
  @ApiOperation({
    summary: 'Makes the worksite, its sheet and its schedule from the proposal kept, in one transaction',
    description: 'Idempotent by `requestId`: the same key and body again answer the same worksite. The planning is screen 3’s.',
  })
  @ApiResponse({ status: 200, description: 'The worksite made' })
  @ApiResponse({ status: 403, description: 'Not on every worksite, or prices without budget:read on every worksite (`daoImport.errors.pricesNeedBudget`)' })
  @ApiResponse({ status: 404, description: 'Unknown, or out of reach' })
  @ApiResponse({ status: 409, description: 'Validated, key taken, not ready, changed meanwhile, a line number twice, or a code taken (field `worksiteCode`)' })
  validate(
    @CurrentUser('id') id: string,
    @CurrentUser('organizationId') organizationId: string,
    @CurrentUser('grant') grant: IAccessGrant,
    @Param('id', UuidPipe) draftId: string,
    @Body() dto: ValidateDaoImportDto,
  ): Promise<IDaoImportValidated> {
    return this.commandBus.execute(new ValidateDaoImportCommand(callerOf(id, organizationId, grant), draftId, dto));
  }
}
