import { Controller, Get, Inject, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { IStoredFile, IStoredFileLink, MAX_FILE_BYTES, Permission } from '@chantia/shared';
import { AuthenticatedUser, CurrentUser, Public, RequirePermissions, WorksiteOf } from '@shared/auth';
import { GetFileLinkQuery, UploadFileCommand } from '../application/file.handlers';
import { FileTooLargeException, MissingFileException } from '../domain/file.exceptions';
import { BLOB_STORE, BlobStore, dispositionFor } from '../domain/file.ports';
import { UuidPipe } from '@shared/validation/uuid';

type MultipartRequest = FastifyRequest & {
  file?: () => Promise<
    | { filename: string; fields?: Record<string, unknown>; toBuffer: () => Promise<Buffer> }
    | undefined
  >;
};

/** A field sent before the file, as `@fastify/multipart` keeps it. */
function fieldOf(fields: Record<string, unknown> | undefined, name: string): string | undefined {
  const field = fields?.[name] as { value?: unknown } | undefined;
  return typeof field?.value === 'string' ? field.value : undefined;
}

/** The one file of a multipart request, whole, and what it is for — or null when there is none. */
async function receive(
  request: MultipartRequest,
): Promise<{ bytes: Buffer; name: string; kind?: string } | null> {
  let part;
  try {
    part = await request.file?.();
  } catch {
    // Not a multipart request at all.
    return null;
  }
  if (!part) {
    return null;
  }
  try {
    return { bytes: await part.toBuffer(), name: part.filename, kind: fieldOf(part.fields, 'kind') };
  } catch (error) {
    const code = (error as { code?: string }).code ?? '';
    if (code === 'FST_REQ_FILE_TOO_LARGE') {
      throw new FileTooLargeException(MAX_FILE_BYTES);
    }
    // Any other broken multipart — too many parts, a field where none is
    // expected: the request is malformed, not the server.
    if (code.startsWith('FST_')) {
      throw new MissingFileException();
    }
    throw error;
  }
}

@ApiTags('Files')
@ApiBearerAuth()
@Controller()
export class FilesController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
    @Inject(BLOB_STORE) private readonly blobs: BlobStore,
  ) {}

  @Post('worksites/:worksiteId/files')
  @RequirePermissions(Permission.FILE_UPLOAD)
  @ApiOperation({
    summary: 'Send a photo or a document to a worksite — multipart: `kind` first, then one `file`',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['kind', 'file'],
      properties: {
        kind: { type: 'string', example: 'site_photo', description: 'What it is for: FILE_KINDS' },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'No file, too large, HEIC, or not a photo, PDF or spreadsheet' })
  @ApiResponse({ status: 503, description: 'No file storage on this server' })
  async upload(
    @CurrentUser() caller: AuthenticatedUser,
    @Param('worksiteId', UuidPipe) worksiteId: string,
    @Req() request: MultipartRequest,
  ): Promise<IStoredFile> {
    return this.commandBus.execute<UploadFileCommand, IStoredFile>(
      new UploadFileCommand(caller, worksiteId, await receive(request)),
    );
  }

  /**
   * Served by this API only with the local driver: in production the URL
   * points straight at the bucket. Public, because an `<img>` sends no token —
   * the signature in the URL is the credential, and it expires.
   */
  @Get('files/raw')
  @Public()
  @ApiOperation({ summary: 'Development only: the bytes behind a signed local URL' })
  async raw(
    @Query('key') key: string,
    @Query('expires') expires: string,
    @Query('signature') signature: string,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const found =
      (await this.blobs.read?.(key ?? '', Number(expires), signature ?? '')) ?? null;
    if (!found) {
      throw new NotFoundException('File not found, or its link has expired');
    }
    await reply
      .header('Content-Type', found.contentType)
      .header('Content-Disposition', dispositionFor(found.contentType))
      .header('X-Content-Type-Options', 'nosniff')
      // The web runs on another origin and shows it in an <img>: the signature,
      // not the origin, is what guards it — as with a bucket's signed URL.
      .header('Cross-Origin-Resource-Policy', 'cross-origin')
      .header('Cache-Control', 'private, max-age=300')
      .send(found.bytes);
  }

  @Get('files/:id')
  @RequirePermissions(Permission.WORKSITE_READ)
  @WorksiteOf('file')
  @ApiOperation({ summary: 'A free file (photo, plan, report), and a URL to read it for a few minutes' })
  @ApiResponse({
    status: 404,
    description: 'Unknown, on a worksite the caller does not see, or a business document’s — served by its own route',
  })
  link(@Param('id', UuidPipe) id: string): Promise<IStoredFileLink> {
    return this.queryBus.execute<GetFileLinkQuery, IStoredFileLink>(new GetFileLinkQuery(id));
  }
}
