import { spawn } from 'node:child_process';
import { Injectable } from '@nestjs/common';
import { PDF_TEXT_LIMITS, type PdfText, type PdfTextReader } from '../domain/pdf-text.port';

/**
 * Runs in a process of its own: pdf.js, through `unpdf`, on bytes from
 * outside, read from stdin; its answer on stdout, as JSON. No environment, no
 * logs. The page count is checked before a page is read; an encrypted file is
 * refused, with a password or without; each page's text, and the whole, are
 * cut at their bounds. Plain CommonJS, run by `node -e`.
 */
const READING = `
const [unpdf, limitsJson] = process.argv.slice(1);
const limits = JSON.parse(limitsJson);
const done = (answer) => process.stdout.write(JSON.stringify(answer), () => process.exit(0));
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => read(new Uint8Array(Buffer.concat(chunks))).catch(() => done({ failure: 'unreadablePdf' })));
async function read(bytes) {
  const { getDocumentProxy } = await import(unpdf);
  let pdf;
  try {
    pdf = await getDocumentProxy(bytes, { verbosity: 0, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, enableXfa: false, useWasm: false });
  } catch (error) {
    return done({ failure: error && error.name === 'PasswordException' ? 'encryptedPdf' : 'unreadablePdf' });
  }
  if ((await pdf.getPermissions()) !== null) {
    return done({ failure: 'encryptedPdf' });
  }
  if (pdf.numPages > limits.pages) {
    return done({ failure: 'tooManyPages' });
  }
  const pages = [];
  let total = 0;
  for (let number = 1; number <= pdf.numPages; number += 1) {
    if (total >= limits.totalChars) {
      pages.push('');
      continue;
    }
    const page = await pdf.getPage(number);
    const content = await page.getTextContent();
    let text = '';
    for (const item of content.items) {
      if (text.length >= limits.pageChars) break;
      text += (typeof item.str === 'string' ? item.str : '') + (item.hasEOL ? '\\n' : ' ');
    }
    text = text.slice(0, Math.min(limits.pageChars, limits.totalChars - total));
    total += text.length;
    pages.push(text);
    page.cleanup();
  }
  done({ pages });
}
`;

/** `unpdf` is ESM only: its entry, imported by URL from the child. */
const UNPDF = new URL(`file://${require.resolve('unpdf')}`).href;

/**
 * Set by the system in the shell that becomes node: the memory the child may
 * map — what a stream inflated by pdf.js takes is counted, not only the JS
 * heap — its CPU time, should it outlive the API, and no core file. It is the
 * first the kernel kills should memory run short. A limit that cannot be set
 * ends the reading: it never runs unbounded.
 */
const BOUNDED = 'ulimit -d "$1" && ulimit -t 90 && ulimit -c 0 || exit 70; { echo 1000 > /proc/self/oom_score_adj; } 2>/dev/null; shift; exec "$@"';

/** Its answer, at most: the text bounds and the JSON around them. */
const ANSWER_MAX_BYTES = 4 * PDF_TEXT_LIMITS.totalChars + 1024 * 1024;

/**
 * Each PDF read in a process of its own, its memory bounded by the system,
 * killed past its time or when the draft's time runs out: a file made to never
 * end, or to fill the memory, ends that process — never the API, which serves
 * everyone on 512 MB. The child gets no environment: no secret reaches it.
 */
@Injectable()
export class ProcessPdfTextReader implements PdfTextReader {
  constructor(private readonly limits: { [K in keyof typeof PDF_TEXT_LIMITS]: number } = PDF_TEXT_LIMITS) {}

  read(bytes: Buffer, stop?: AbortSignal): Promise<PdfText> {
    if (stop?.aborted) {
      return Promise.reject(stop.reason as Error);
    }
    const { pages, pageChars, totalChars } = this.limits;
    return new Promise((resolve, reject) => {
      const child = spawn(
        '/bin/sh',
        ['-c', BOUNDED, 'sh', String(this.limits.memoryMb * 1024), process.execPath, `--max-old-space-size=${this.limits.heapMb}`, '-e', READING, UNPDF, JSON.stringify({ pages, pageChars, totalChars })],
        { env: {}, stdio: ['pipe', 'pipe', 'ignore'] },
      );
      const out: Buffer[] = [];
      let size = 0;
      let settled = false;
      const end = () => {
        settled = true;
        clearTimeout(timer);
        stop?.removeEventListener('abort', stopped);
        child.kill('SIGKILL');
      };
      const settle = (answer: PdfText) => {
        if (!settled) {
          end();
          resolve(answer);
        }
      };
      const stopped = () => {
        if (!settled) {
          end();
          reject(stop!.reason as Error);
        }
      };
      stop?.addEventListener('abort', stopped, { once: true });
      const timer = setTimeout(() => settle({ failure: 'unreadablePdf' }), this.limits.maxMs);
      child.stdout.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > ANSWER_MAX_BYTES) {
          settle({ failure: 'unreadablePdf' });
          return;
        }
        out.push(chunk);
      });
      child.once('error', () => settle({ failure: 'unreadablePdf' }));
      child.once('close', (code) => settle(code === 0 ? answerOf(Buffer.concat(out), this.limits) : { failure: 'unreadablePdf' }));
      // A child gone early closes its stdin: not an error of the API.
      child.stdin.on('error', () => undefined);
      child.stdin.end(bytes);
    });
  }
}

/** The child's answer, checked against the same bounds: its own shape, or `unreadablePdf`. */
export function answerOf(raw: Buffer, limits: { pages: number; pageChars: number; totalChars: number }): PdfText {
  try {
    const answer = JSON.parse(raw.toString('utf8')) as unknown;
    if (typeof answer === 'object' && answer !== null) {
      if ('pages' in answer && Array.isArray(answer.pages) && answer.pages.every((page) => typeof page === 'string')) {
        const pages = answer.pages as string[];
        const within = pages.length <= limits.pages && pages.every((page) => page.length <= limits.pageChars) && pages.reduce((sum, page) => sum + page.length, 0) <= limits.totalChars;
        return within ? { pages } : { failure: 'unreadablePdf' };
      }
      if ('failure' in answer && (answer.failure === 'tooManyPages' || answer.failure === 'encryptedPdf' || answer.failure === 'unreadablePdf')) {
        return { failure: answer.failure };
      }
    }
  } catch {
    // Not JSON: the child ended mid-answer.
  }
  return { failure: 'unreadablePdf' };
}
