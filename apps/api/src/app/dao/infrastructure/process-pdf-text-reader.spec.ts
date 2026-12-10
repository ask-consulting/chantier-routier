import { createHash } from 'node:crypto';
import { createDeflate } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { PDFDocument, PDFHexString, StandardFonts } from 'pdf-lib';
import { PDF_TEXT_LIMITS } from '../domain/pdf-text.port';
import { answerOf, ProcessPdfTextReader } from './process-pdf-text-reader';

/** A PDF made up here: pages of text, no real tender. */
async function aPdf(pages: string[], change?: (doc: PDFDocument) => void): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of pages) {
    const page = doc.addPage([595, 842]);
    if (text) {
      page.drawText(text, { x: 20, y: 800, size: 4, font, lineHeight: 5, maxWidth: 560 });
    }
  }
  change?.(doc);
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

/**
 * A one-page PDF whose content stream, a few hundred kilobytes, inflates to
 * `inflatedMb` megabytes of spaces: deflated here chunk by chunk, never whole
 * in this process.
 */
async function anInflatingPdf(inflatedMb: number): Promise<Buffer> {
  const deflate = createDeflate({ level: 9 });
  const parts: Buffer[] = [];
  deflate.on('data', (chunk: Buffer) => parts.push(chunk));
  const megabyte = Buffer.alloc(1024 * 1024, 0x20);
  for (let n = 0; n < inflatedMb; n += 1) {
    if (!deflate.write(megabyte)) {
      await new Promise((resolve) => deflate.once('drain', resolve));
    }
  }
  await new Promise((resolve) => deflate.end(resolve));
  const stream = Buffer.concat(parts);
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>'),
    Buffer.concat([Buffer.from(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`), stream, Buffer.from('\nendstream')]),
  ];
  const chunks = [Buffer.from('%PDF-1.4\n')];
  const offsets: number[] = [];
  let at = chunks[0]!.length;
  objects.forEach((body, index) => {
    offsets.push(at);
    const object = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')]);
    chunks.push(object);
    at += object.length;
  });
  const xref = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f ', ...offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n `)].join('\n');
  chunks.push(Buffer.from(`${xref}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

/** RC4, for the standard security handler of revision 2: enough to make an encrypted PDF, here only. */
function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Array.from({ length: 256 }, (_, index) => index);
  for (let i = 0, j = 0; i < 256; i += 1) {
    j = (j + s[i]! + key[i % key.length]!) % 256;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  const out = Buffer.alloc(data.length);
  for (let n = 0, i = 0, j = 0; n < data.length; n += 1) {
    i = (i + 1) % 256;
    j = (j + s[i]!) % 256;
    [s[i], s[j]] = [s[j]!, s[i]!];
    out[n] = data[n]! ^ s[(s[i]! + s[j]!) % 256]!;
  }
  return out;
}

/** Encrypted with an owner's password only: it opens with no password at all — still refused. */
function ownerLocked(doc: PDFDocument): void {
  const pad = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
  const id = Buffer.alloc(16, 0x22);
  const owner = rc4(createHash('md5').update(Buffer.concat([Buffer.from('owner'), pad]).subarray(0, 32)).digest().subarray(0, 5), pad);
  const p = Buffer.alloc(4);
  p.writeInt32LE(-4);
  const key = createHash('md5').update(Buffer.concat([pad, owner, p, id])).digest().subarray(0, 5);
  doc.context.trailerInfo.Encrypt = doc.context.obj({
    Filter: 'Standard',
    V: 1,
    R: 2,
    O: PDFHexString.of(owner.toString('hex')),
    U: PDFHexString.of(rc4(key, pad).toString('hex')),
    P: -4,
  });
  doc.context.trailerInfo.ID = doc.context.obj([PDFHexString.of(id.toString('hex')), PDFHexString.of(id.toString('hex'))]);
}

describe('a PDF from outside, read in a thread of its own (docs/29)', () => {
  const reader = new ProcessPdfTextReader();

  it('reads each page’s text', async () => {
    const read = await reader.read(await aPdf(['Bordereau des prix', 'Délai d exécution : 180 jours']));
    expect(read).toEqual({ truncated: false, pages: [expect.stringContaining('Bordereau des prix'), expect.stringContaining('180 jours')] });
  });

  it('refuses more pages than a draft takes, before reading one', async () => {
    expect(await reader.read(await aPdf(Array.from({ length: PDF_TEXT_LIMITS.pages + 1 }, () => '')))).toEqual({ failure: 'tooManyPages' });
  });

  it('cuts a page’s text, and the whole, at their bounds', async () => {
    const huge = 'Déblai '.repeat(4_000);
    const read = await new ProcessPdfTextReader({ ...PDF_TEXT_LIMITS, pageChars: 1_000, totalChars: 1_500 }).read(await aPdf([huge, huge, huge]));
    expect('pages' in read && read.pages.map((page) => page.length)).toEqual([1_000, 500, 0]);
    expect('pages' in read && read.truncated).toBe(true);
  });

  it('says whether some text was left out: a page past its bound, the whole past its own, never a text that fits', async () => {
    const limits = { ...PDF_TEXT_LIMITS, pageChars: 1_000, totalChars: 1_500 };
    const truncated = async (pages: string[], bounds = limits) => {
      const read = await new ProcessPdfTextReader(bounds).read(await aPdf(pages));
      return 'pages' in read ? read.truncated : read;
    };
    expect(await truncated(['Avis', 'Bordereau'])).toBe(false);
    expect(await truncated(['Déblai '.repeat(200)])).toBe(true);
    expect(await truncated(['Déblai '.repeat(100), 'Déblai '.repeat(100)])).toBe(false);
    expect(await truncated(['Déblai '.repeat(100), 'Déblai '.repeat(100), 'Déblai '.repeat(100)])).toBe(true);
    // The whole reached exactly by a page: the next one, not read, is said left out.
    const first = await reader.read(await aPdf(['Avis']));
    const exactly = 'pages' in first ? first.pages[0]!.length : 0;
    expect(await truncated(['Avis'], { ...limits, totalChars: exactly })).toBe(false);
    expect(await truncated(['Avis', 'Bordereau'], { ...limits, totalChars: exactly })).toBe(true);
  });

  it('fails a truncated file, a file that is not a PDF, and an encrypted one — never throws', async () => {
    const whole = await aPdf(['Avis']);
    expect(await reader.read(whole.subarray(0, whole.length / 3))).toEqual({ failure: 'unreadablePdf' });
    expect(await reader.read(Buffer.from('<html>not a PDF</html>'))).toEqual({ failure: 'unreadablePdf' });
    const locked = await aPdf(['Avis'], (doc) => {
      doc.context.trailerInfo.Encrypt = doc.context.obj({
        Filter: 'Standard',
        V: 1,
        R: 2,
        O: PDFHexString.of('00'.repeat(32)),
        U: PDFHexString.of('11'.repeat(32)),
        P: -4,
      });
      doc.context.trailerInfo.ID = doc.context.obj([PDFHexString.of('22'.repeat(16)), PDFHexString.of('22'.repeat(16))]);
    });
    expect(await reader.read(locked)).toEqual({ failure: 'encryptedPdf' });
    expect(await reader.read(await aPdf(['Avis'], ownerLocked))).toEqual({ failure: 'encryptedPdf' });
  });

  it('fails a stream that inflates past the memory its process may map — the limit, and nothing else, fails it', async () => {
    const bomb = await anInflatingPdf(100);
    expect(bomb.length).toBeLessThan(1024 * 1024);
    expect(await reader.read(bomb)).toEqual({ failure: 'unreadablePdf' });
    // The same file, the process allowed more: read — what failed it was the limit.
    expect(await new ProcessPdfTextReader({ ...PDF_TEXT_LIMITS, memoryMb: 1024 }).read(bomb)).toEqual({ truncated: false, pages: [''] });
    expect(await reader.read(await aPdf(['Encore lisible']))).toEqual({ truncated: false, pages: [expect.stringContaining('Encore lisible')] });
  });

  it('takes from the process no answer past the bounds: too many pages, a page or the whole too long', () => {
    const limits = { pages: 2, pageChars: 3, totalChars: 5 };
    const of = (answer: unknown) => answerOf(Buffer.from(JSON.stringify(answer)), limits);
    expect(of({ pages: ['abc', 'de'] })).toEqual({ truncated: false, pages: ['abc', 'de'] });
    // Cut, only when the process says so, and in so many words.
    expect(of({ pages: ['abc'], cut: true })).toEqual({ truncated: true, pages: ['abc'] });
    expect(of({ pages: ['abc'], cut: 'yes' })).toEqual({ truncated: false, pages: ['abc'] });
    expect(of({ pages: ['a', 'b', 'c'] })).toEqual({ failure: 'unreadablePdf' });
    expect(of({ pages: ['abcd'] })).toEqual({ failure: 'unreadablePdf' });
    expect(of({ pages: ['abc', 'def'] })).toEqual({ failure: 'unreadablePdf' });
    expect(of({ pages: [1] })).toEqual({ failure: 'unreadablePdf' });
    expect(of({ failure: 'encryptedPdf' })).toEqual({ failure: 'encryptedPdf' });
    expect(of({ failure: 'elsewhere' })).toEqual({ failure: 'unreadablePdf' });
    expect(answerOf(Buffer.from('{"pages":['), limits)).toEqual({ failure: 'unreadablePdf' });
    // Cleaned as a Word document's parts: no control character but tab and new line, no mark that turns text around, no NUL.
    const wide = (answer: unknown) => answerOf(Buffer.from(JSON.stringify(answer)), { pages: 5, pageChars: 50, totalChars: 100 });
    expect(wide({ pages: ['a\u202eb\u0007c\u2069d', 'e\tf\ng'] })).toEqual({ truncated: false, pages: ['abcd', 'e\tf\ng'] });
    expect(wide({ pages: ['a\u0000b'] })).toEqual({ failure: 'unreadablePdf' });
  });

  it('ends the reading at once when the draft’s time runs out, rejecting with its reason', async () => {
    const reader = new ProcessPdfTextReader();
    const stop = new AbortController();
    const reading = reader.read(await aPdf(['Article 1']), stop.signal);
    stop.abort(new Error('past its time'));
    await expect(reading).rejects.toThrow('past its time');
    await expect(reader.read(await aPdf(['Article 1']), stop.signal)).rejects.toThrow('past its time');
  });

  it('stops a reading past its time: the file fails, the server goes on', async () => {
    const started = Date.now();
    expect(await new ProcessPdfTextReader({ ...PDF_TEXT_LIMITS, maxMs: 1 }).read(await aPdf(['Avis', 'CCAP']))).toEqual({ failure: 'unreadablePdf' });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await reader.read(await aPdf(['Encore lisible']))).toEqual({ truncated: false, pages: [expect.stringContaining('Encore lisible')] });
  });
}, 60_000);
