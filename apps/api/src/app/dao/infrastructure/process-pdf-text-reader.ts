import { Injectable } from '@nestjs/common';
import { PDF_TEXT_LIMITS, type PdfText, type PdfTextReader } from '../domain/pdf-text.port';
import { cleanedTexts } from '../domain/read-text';
import { runBounded } from './bounded-child';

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
  // Whether some text was left out at a bound: the screen says lines may be missing.
  let cut = false;
  for (let number = 1; number <= pdf.numPages; number += 1) {
    if (total >= limits.totalChars) {
      cut = true;
      pages.push('');
      continue;
    }
    const page = await pdf.getPage(number);
    const content = await page.getTextContent();
    let text = '';
    for (const item of content.items) {
      // Past its bound, the rest of the page is not read: at most one item more than the bound was taken, cut below as
      // the text is then longer than its room.
      if (text.length > limits.pageChars) break;
      text += (typeof item.str === 'string' ? item.str : '') + (item.hasEOL ? '\\n' : ' ');
    }
    const room = Math.min(limits.pageChars, limits.totalChars - total);
    if (text.length > room) cut = true;
    text = text.slice(0, room);
    total += text.length;
    pages.push(text);
    page.cleanup();
  }
  done({ pages, cut });
}
`;

/** `unpdf` is ESM only: its entry, imported by URL from the child. */
const UNPDF = new URL(`file://${require.resolve('unpdf')}`).href;

/** Its answer, at most: the text bounds and the JSON around them. */
const ANSWER_MAX_BYTES = 4 * PDF_TEXT_LIMITS.totalChars + 1024 * 1024;

/** Each PDF read in a bounded process of its own (`runBounded`): the API never reads one itself. */
@Injectable()
export class ProcessPdfTextReader implements PdfTextReader {
  constructor(private readonly limits: { [K in keyof typeof PDF_TEXT_LIMITS]: number } = PDF_TEXT_LIMITS) {}

  async read(bytes: Buffer, stop?: AbortSignal): Promise<PdfText> {
    const { pages, pageChars, totalChars, maxMs, heapMb, memoryMb } = this.limits;
    const out = await runBounded(READING, [UNPDF, JSON.stringify({ pages, pageChars, totalChars })], bytes, { maxMs, heapMb, memoryMb, answerMaxBytes: ANSWER_MAX_BYTES }, stop);
    return out === null ? { failure: 'unreadablePdf' } : answerOf(out, this.limits);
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
        const cleaned = within ? cleanedTexts(pages) : null;
        return cleaned ? { pages: cleaned, truncated: 'cut' in answer && answer.cut === true } : { failure: 'unreadablePdf' };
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
