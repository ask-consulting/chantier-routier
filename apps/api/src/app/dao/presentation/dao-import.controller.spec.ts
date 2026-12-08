import multipart from '@fastify/multipart';
import Fastify from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DAO_IMPORT_LIMITS, MAX_FILE_BYTES } from '@chantia/shared';
import { DaoImportFileException } from '../domain/dao-import.exceptions';
import { arrivingFiles } from './dao-import.controller';

/** A multipart body by hand: the parts given, in order. */
function multipartBody(parts: ({ field: string; value: string } | { file: string; bytes: Uint8Array })[]) {
  const boundary = '----chantia-test';
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`));
    if ('field' in part) {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.field}"\r\n\r\n${part.value}\r\n`));
    } else {
      chunks.push(
        Buffer.from(`Content-Disposition: form-data; name="files"; filename="${part.file}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
        Buffer.from(part.bytes),
        Buffer.from('\r\n'),
      );
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

const pdf = (size = 16) => {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode('%PDF-1.7'));
  return bytes;
};

/**
 * The receiving end on a real Fastify, registered as `main.ts` registers it —
 * the files module's narrower limits included — so that the upload's own are
 * seen to hold over them.
 */
describe('the files of a tender, on a real multipart request', () => {
  const app = Fastify();

  beforeAll(async () => {
    await app.register(multipart, {
      limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 1, fieldSize: 1024, parts: 2 },
    });
    // `stopAfter`: the reader stops after that many files, as the handler does on a refusal.
    app.post('/upload', async (request, reply) => {
      const stopAfter = Number((request.query as { stopAfter?: string }).stopAfter ?? Infinity);
      const seen: { name: string; bytes: number }[] = [];
      try {
        for await (const file of arrivingFiles(request as never)) {
          seen.push({ name: file.name, bytes: file.bytes.length });
          if (seen.length >= stopAfter) {
            throw new DaoImportFileException('fileType');
          }
        }
        return reply.send({ seen });
      } catch (error) {
        if (error instanceof DaoImportFileException) {
          return reply.status(400).send({ problem: error.problem, seen });
        }
        throw error;
      }
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  const send = (parts: Parameters<typeof multipartBody>[0], query = '') =>
    app.inject({ method: 'POST', url: `/upload${query}`, ...multipartBody(parts) }).then((response) => response.json());

  it('reads each file whole, in order, past the files module’s one file and its bytes', async () => {
    const big = pdf(MAX_FILE_BYTES + 1);
    expect(await send([{ file: 'a.pdf', bytes: pdf() }, { file: 'dossier/b.pdf', bytes: big }, { file: 'c.xlsx', bytes: pdf() }])).toEqual({
      seen: [
        { name: 'a.pdf', bytes: 16 },
        // The path is the browser's: only its last segment arrives.
        { name: 'b.pdf', bytes: big.length },
        { name: 'c.xlsx', bytes: 16 },
      ],
    });
  });

  it('refuses a file past a PDF’s bytes while it streams in', async () => {
    expect(await send([{ file: 'a.pdf', bytes: pdf(DAO_IMPORT_LIMITS.pdfBytes + 1) }])).toMatchObject({ problem: 'tooLarge' });
  });

  it('refuses more files than a draft takes', async () => {
    const files = Array.from({ length: DAO_IMPORT_LIMITS.pdfFiles + DAO_IMPORT_LIMITS.xlsxFiles + 1 }, (_, index) => ({ file: `${index}.pdf`, bytes: pdf() }));
    expect(await send(files)).toMatchObject({ problem: 'tooManyFiles' });
  });

  it('refuses a field sent along as no file the draft takes, and a request that is not multipart as no file', async () => {
    expect(await send([{ field: 'lot', value: '2' }, { file: 'a.pdf', bytes: pdf() }])).toMatchObject({ problem: 'fileType' });
    const response = await app.inject({ method: 'POST', url: '/upload', payload: { files: [] } });
    expect(response.json()).toMatchObject({ problem: 'noFile' });
  });

  it('answers when the reader stops at the first file, the others still unread', async () => {
    expect(await send([{ file: 'a.pdf', bytes: pdf() }, { file: 'b.pdf', bytes: pdf(1024 * 1024) }, { file: 'c.pdf', bytes: pdf() }], '?stopAfter=1')).toEqual({
      problem: 'fileType',
      seen: [{ name: 'a.pdf', bytes: 16 }],
    });
  });
});
