import { Injectable } from '@nestjs/common';
import { Worker } from 'node:worker_threads';
import { PDF_TEXT_LIMITS, type PdfText, type PdfTextReader } from '../domain/pdf-text.port';

/**
 * Runs in its own thread: pdf.js, through `unpdf`, on bytes from outside.
 * The page count is checked before a page is read; an encrypted file is
 * refused, with a password or without; each page's text, and the whole, are
 * cut at their bounds. Plain JavaScript: it runs as is, built or not.
 */
const READING = `
const { parentPort, workerData } = require('node:worker_threads');
const { unpdf, bytes, limits } = workerData;
const done = (answer) => parentPort.postMessage(answer);
(async () => {
  const { getDocumentProxy } = await import(unpdf);
  let pdf;
  try {
    pdf = await getDocumentProxy(new Uint8Array(bytes));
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
})().catch(() => done({ failure: 'unreadablePdf' }));
`;

/** `unpdf` is ESM only: its entry, imported by URL from the thread. */
const UNPDF = new URL(`file://${require.resolve('unpdf')}`).href;

/**
 * Each PDF read in a thread of its own, its memory bounded, stopped past its
 * time: a file made to never end, or to fill the memory, ends that thread —
 * never the API, which serves everyone on 512 MB.
 */
@Injectable()
export class WorkerPdfTextReader implements PdfTextReader {
  constructor(private readonly limits: { [K in keyof typeof PDF_TEXT_LIMITS]: number } = PDF_TEXT_LIMITS) {}

  read(bytes: Buffer, stop?: AbortSignal): Promise<PdfText> {
    if (stop?.aborted) {
      return Promise.reject(stop.reason as Error);
    }
    const copy = new Uint8Array(bytes).buffer;
    return new Promise((resolve, reject) => {
      const worker = new Worker(READING, {
        eval: true,
        workerData: { unpdf: UNPDF, bytes: copy, limits: this.limits },
        transferList: [copy],
        resourceLimits: { maxOldGenerationSizeMb: this.limits.heapMb },
      });
      let settled = false;
      const end = () => {
        settled = true;
        clearTimeout(timer);
        stop?.removeEventListener('abort', stopped);
        void worker.terminate();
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
          reject(stop!.reason);
        }
      };
      stop?.addEventListener('abort', stopped, { once: true });
      const timer = setTimeout(() => settle({ failure: 'unreadablePdf' }), this.limits.maxMs);
      worker.once('message', (answer: PdfText) => settle(answer));
      worker.once('error', () => settle({ failure: 'unreadablePdf' }));
      worker.once('exit', () => settle({ failure: 'unreadablePdf' }));
    });
  }
}
